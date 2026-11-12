"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { fromDatabaseError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { parsePriceToMinor } from "@/modules/accommodations";
import { getAccessToken } from "./mercadopago/account";
import { createOrder } from "./mercadopago/client";
import { confirmTransferSchema, paymentLinkSchema, paymentSettingsSchema, recordPaymentSchema, reversePaymentSchema, type FormState } from "./schemas";

const KNOWN = [
  "exceeds_balance",
  "invalid_amount",
  "invalid_method",
  "booking_cancelled",
  "already_reversed",
  "organization_suspended",
  "no_payment_account",
  "provider_payment",
  "hold_expired",
  "invalid_transition",
  "transfer_needs_alias_and_whatsapp",
  "invalid_settings",
] as const;

async function failure(error: { code?: string; message?: string }, event: string, organizationId: string): Promise<FormState> {
  const t = await getTranslations("payments.errors");
  const known = KNOWN.find((k) => error.message?.includes(k));
  if (known) return { error: t(known) };
  const app = fromDatabaseError(error);
  logger.error({ event, reference: app.reference, organizationId, code: app.code });
  return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
}

async function invalid(error: ZodError): Promise<FormState> {
  const t = await getTranslations("payments.errors");
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!fieldErrors[key]) {
      try {
        fieldErrors[key] = t(issue.message as never);
      } catch {
        fieldErrors[key] = t("invalidValue");
      }
    }
  }
  return { fieldErrors };
}

export async function recordPayment(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = recordPaymentSchema.safeParse({
    bookingId: formData.get("bookingId"),
    amount: formData.get("amount")?.toString() ?? "",
    method: formData.get("method"),
    reference: formData.get("reference")?.toString() || undefined,
  });
  if (!parsed.success) return invalid(parsed.error);
  const minor = parsePriceToMinor(parsed.data.amount);
  if (minor === null || minor <= 0) return { fieldErrors: { amount: (await getTranslations("payments.errors"))("amountInvalid") } };

  const context = await requirePermission("payments.record");
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_payment", {
    p_booking_id: parsed.data.bookingId,
    p_amount_minor: minor,
    p_method: parsed.data.method,
    p_reference: parsed.data.reference,
  });
  if (error) return failure(error, "payments.record_failed", context.organizationId);
  revalidatePath("/reservas", "layout");
  return { done: true };
}

export async function reversePayment(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = reversePaymentSchema.safeParse({ id: formData.get("id"), reference: formData.get("reference")?.toString() || undefined });
  if (!parsed.success) return invalid(parsed.error);
  const context = await requirePermission("payments.refund");
  const supabase = await createClient();
  const { error } = await supabase.rpc("reverse_payment", { p_payment_id: parsed.data.id, p_reference: parsed.data.reference });
  if (error) return failure(error, "payments.reverse_failed", context.organizationId);
  revalidatePath("/reservas", "layout");
  return { done: true };
}

/** Creates a Mercado Pago link for part or all of the balance. Reserve in the database, call the provider, store the answer. */
export async function createPaymentLink(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = paymentLinkSchema.safeParse({ bookingId: formData.get("bookingId"), amount: formData.get("amount")?.toString() ?? "" });
  if (!parsed.success) return invalid(parsed.error);
  const minor = parsePriceToMinor(parsed.data.amount);
  if (minor === null || minor <= 0) return { fieldErrors: { amount: (await getTranslations("payments.errors"))("amountInvalid") } };

  const context = await requirePermission("payments.record");
  const supabase = await createClient();
  const prepared = await supabase.rpc("prepare_payment_link", { p_booking_id: parsed.data.bookingId, p_amount_minor: minor });
  if (prepared.error) return failure(prepared.error, "payments.link_prepare_failed", context.organizationId);
  const linkId = prepared.data as string;

  try {
    const token = await getAccessToken();
    if (!token) throw new Error("no_account");
    const order = await createOrder({ accessToken: token, linkId, amountMinor: minor, title: (await getTranslations("payments.link"))("itemTitle") });
    const attached = await supabase.rpc("attach_payment_link", { p_link_id: linkId, p_order_id: order.id, p_checkout_url: order.checkout_url });
    if (attached.error) throw new Error("attach_failed");
  } catch {
    await supabase.rpc("discard_payment_link", { p_link_id: linkId });
    logger.error({ event: "payments.link_failed", organizationId: context.organizationId, code: "provider" });
    return { error: (await getTranslations("payments.errors"))("linkFailed") };
  }
  revalidatePath("/reservas", "layout");
  return { done: true };
}

/** The owner confirms a transfer: records the amount of the receipt and turns the held booking into a confirmed one. */
export async function confirmTransferPayment(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = confirmTransferSchema.safeParse({
    bookingId: formData.get("bookingId"),
    amount: formData.get("amount")?.toString() ?? "",
    reference: formData.get("reference")?.toString() || undefined,
  });
  if (!parsed.success) return invalid(parsed.error);
  const minor = parsePriceToMinor(parsed.data.amount);
  if (minor === null || minor <= 0) return { fieldErrors: { amount: (await getTranslations("payments.errors"))("amountInvalid") } };

  const context = await requirePermission("payments.record");
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_transfer_payment", {
    p_booking_id: parsed.data.bookingId,
    p_amount_minor: minor,
    p_reference: parsed.data.reference,
  });
  if (error) return failure(error, "payments.confirm_transfer_failed", context.organizationId);
  revalidatePath("/reservas", "layout");
  return { done: true };
}

/** Which ways of paying the organization offers on its public sites, and how much it charges. */
export async function savePaymentSettings(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = paymentSettingsSchema.safeParse({
    acceptMercadoPago: formData.get("acceptMercadoPago") === "on",
    acceptTransfer: formData.get("acceptTransfer") === "on",
    alias: formData.get("alias")?.toString() ?? "",
    whatsapp: formData.get("whatsapp")?.toString() ?? "",
    chargeMode: formData.get("chargeMode"),
    holdHours: formData.get("holdHours"),
  });
  if (!parsed.success) return invalid(parsed.error);

  const context = await requirePermission("payment_accounts.manage");
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_payment_settings", {
    p_accept_mercadopago: parsed.data.acceptMercadoPago,
    p_accept_transfer: parsed.data.acceptTransfer,
    p_alias: parsed.data.alias || null,
    p_whatsapp: parsed.data.whatsapp || null,
    p_charge_mode: parsed.data.chargeMode,
    p_transfer_hold_hours: parsed.data.holdHours,
  });
  if (error) return failure(error, "payments.settings_failed", context.organizationId);
  revalidatePath("/ajustes/cobros");
  return { done: true };
}
