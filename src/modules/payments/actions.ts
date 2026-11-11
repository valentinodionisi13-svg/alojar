"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { fromDatabaseError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { parsePriceToMinor } from "@/modules/accommodations";
import { recordPaymentSchema, reversePaymentSchema, type FormState } from "./schemas";

const KNOWN = [
  "exceeds_balance",
  "invalid_amount",
  "invalid_method",
  "booking_cancelled",
  "already_reversed",
  "organization_suspended",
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
