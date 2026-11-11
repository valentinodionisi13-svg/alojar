"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { AppError, fromDatabaseError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { parsePriceToMinor } from "@/modules/accommodations";
import { bookingSchema, cancelSchema, statusSchema, type FormState } from "./schemas";

type DbError = { code?: string; message?: string };

/** Messages our SQL functions raise on purpose. Anything else is a generic failure. */
const KNOWN = [
  "no_availability",
  "too_many_guests",
  "check_in_in_past",
  "invalid_dates",
  "stay_too_long",
  "invalid_guest",
  "invalid_total",
  "no_rate",
  "unit_not_available",
  "invalid_transition",
  "organization_suspended",
] as const;

async function failure(error: DbError, event: string, organizationId: string): Promise<FormState> {
  const t = await getTranslations("bookings.errors");
  const minNights = /min_nights:(\d+)/.exec(error.message ?? "");
  if (minNights) return { error: t("minNights", { count: Number(minNights[1]) }) };
  const known = KNOWN.find((k) => error.message?.includes(k));
  if (known) return { error: t(known) };
  const app = fromDatabaseError(error);
  if (app.code === "conflict") return { error: t("no_availability") };
  logger.error({ event, reference: app.reference, organizationId, code: app.code });
  return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
}

async function invalid(error: ZodError): Promise<FormState> {
  const t = await getTranslations("bookings.errors");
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

/** Confirms the caller can see the type (RLS) and returns the property it belongs to. */
async function loadType(unitTypeId: string): Promise<{ id: string; property_id: string }> {
  const supabase = await createClient();
  const { data } = await supabase.from("unit_types").select("id, property_id").eq("id", unitTypeId).maybeSingle();
  if (!data) throw new AppError("forbidden");
  return data as { id: string; property_id: string };
}

export async function createBooking(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = bookingSchema.safeParse({
    unitTypeId: formData.get("unitTypeId"),
    from: formData.get("from"),
    to: formData.get("to"),
    guests: formData.get("guests"),
    name: formData.get("name"),
    phone: formData.get("phone"),
    email: formData.get("email")?.toString() ?? "",
    notes: formData.get("notes")?.toString() || undefined,
    unitId: formData.get("unitId")?.toString() ?? "",
    total: formData.get("total")?.toString() ?? "",
  });
  if (!parsed.success) return invalid(parsed.error);
  const d = parsed.data;

  let totalMinor: number | null = null;
  if (d.total?.trim()) {
    totalMinor = parsePriceToMinor(d.total);
    if (totalMinor === null) return { fieldErrors: { total: (await getTranslations("bookings.errors"))("totalInvalid") } };
  }

  const type = await loadType(d.unitTypeId);
  const context = await requirePermission("bookings.create", type.property_id);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_booking", {
    p_unit_type_id: type.id,
    p_check_in: d.from,
    p_check_out: d.to,
    p_guests: d.guests,
    p_guest_name: d.name,
    p_guest_phone: d.phone,
    p_guest_email: d.email || undefined,
    p_notes: d.notes,
    p_unit_id: d.unitId || undefined,
    p_total_minor: totalMinor ?? undefined,
  });
  if (error || !data) return failure(error ?? {}, "bookings.create_failed", context.organizationId);
  revalidatePath("/reservas");
  revalidatePath("/calendario");
  redirect(`/reservas/${data}`);
}

export async function setBookingStatus(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = statusSchema.safeParse({ id: formData.get("id"), status: formData.get("status") });
  if (!parsed.success) return invalid(parsed.error);
  const context = await requirePermission("checkin.manage");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_booking_status", { p_id: parsed.data.id, p_status: parsed.data.status });
  if (error) return failure(error, "bookings.status_failed", context.organizationId);
  revalidatePath("/reservas", "layout");
  revalidatePath("/calendario");
  return { done: true };
}

export async function cancelBooking(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = cancelSchema.safeParse({ id: formData.get("id"), reason: formData.get("reason")?.toString() || undefined });
  if (!parsed.success) return invalid(parsed.error);
  const context = await requirePermission("bookings.cancel");
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_booking", { p_id: parsed.data.id, p_reason: parsed.data.reason });
  if (error) return failure(error, "bookings.cancel_failed", context.organizationId);
  revalidatePath("/reservas", "layout");
  revalidatePath("/calendario");
  return { done: true };
}
