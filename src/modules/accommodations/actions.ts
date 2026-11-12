"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { AppError, fromDatabaseError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import {
  addDays,
  baseRateSchema,
  blockSchema,
  idSchema,
  parsePriceToMinor,
  quotaSchema,
  seasonSchema,
  unitSchema,
  unitTypeSchema,
  updateUnitTypeSchema,
  type FormState,
} from "./schemas";

type DbError = { code?: string; message?: string };

/** Messages our SQL functions raise on purpose. Anything else is a generic failure. */
const KNOWN = [
  "not_enough_availability",
  "quota_in_use",
  "invalid_dates",
  "stay_too_long",
  "unit_not_available",
  "unit_type_not_pooled",
  "invalid_quantity",
  "organization_suspended",
] as const;

async function failure(error: DbError, event: string, organizationId: string): Promise<FormState> {
  const t = await getTranslations("accommodations.errors");
  const known = KNOWN.find((k) => error.message?.includes(k));
  if (known) return { error: t(known) };
  const app = fromDatabaseError(error);
  if (app.code === "plan_limit_reached") return { error: (await getTranslations("errors"))("planLimitReached") };
  if (app.code === "conflict") return { error: t("conflict") };
  logger.error({ event, reference: app.reference, organizationId, code: app.code });
  return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
}

async function invalid(error: ZodError): Promise<FormState> {
  const t = await getTranslations("accommodations.errors");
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

function priceError(t: Awaited<ReturnType<typeof getTranslations>>): FormState {
  return { fieldErrors: { price: t("priceInvalid") } };
}

function list(formData: FormData, key: string): string[] {
  return formData.getAll(key).filter((v): v is string => typeof v === "string");
}

/** Reads a value from the type that the caller can see: confirms scope and returns its property. */
async function loadType(unitTypeId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("unit_types")
    .select("id, property_id, kind, name")
    .eq("id", unitTypeId)
    .maybeSingle();
  if (!data) throw new AppError("forbidden");
  return data as { id: string; property_id: string; kind: "individual" | "pooled"; name: string };
}

export async function createUnitType(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = unitTypeSchema.safeParse({
    propertyId: formData.get("propertyId"),
    name: formData.get("name"),
    description: formData.get("description") || undefined,
    kind: formData.get("kind"),
    maxGuests: formData.get("maxGuests"),
    bedrooms: formData.get("bedrooms"),
    amenities: list(formData, "amenities"),
    quota: formData.get("quota") || undefined,
    basePrice: formData.get("basePrice")?.toString() || undefined,
    minNights: formData.get("minNights") || undefined,
  });
  if (!parsed.success) return invalid(parsed.error);
  const d = parsed.data;
  const tErr = await getTranslations("accommodations.errors");
  const priceMinor = d.basePrice ? parsePriceToMinor(d.basePrice) : null;
  if (d.basePrice && priceMinor === null) return { fieldErrors: { basePrice: tErr("priceInvalid") } };

  const context = await requirePermission("units.manage", d.propertyId);
  if (priceMinor !== null) await requirePermission("rates.manage", d.propertyId);

  const supabase = await createClient();
  const { data: type, error } = await supabase
    .from("unit_types")
    .insert({
      organization_id: context.organizationId,
      property_id: d.propertyId,
      name: d.name,
      description: d.description ?? null,
      kind: d.kind,
      max_guests: d.maxGuests,
      bedrooms: d.bedrooms,
      amenities: d.amenities,
    })
    .select("id")
    .single();
  if (error) return failure(error, "accommodations.type_create_failed", context.organizationId);

  if (d.kind === "pooled" && d.quota) {
    const { error: quotaError } = await supabase.rpc("set_pooled_quota", { p_unit_type_id: type.id, p_quota: d.quota });
    if (quotaError) return failure(quotaError, "accommodations.quota_failed", context.organizationId);
  }
  if (priceMinor !== null) {
    const { error: rateError } = await supabase.from("rates").insert({
      organization_id: context.organizationId,
      property_id: d.propertyId,
      unit_type_id: type.id,
      name: "Base",
      price_minor: priceMinor,
      min_nights: d.minNights ?? 1,
    });
    if (rateError) return failure(rateError, "accommodations.rate_failed", context.organizationId);
  }
  logger.info({ event: "accommodations.type_created", organizationId: context.organizationId, entityType: "unit_type", entityId: type.id });
  redirect(`/alojamientos/${type.id}?nuevo=1`);
}

export async function updateUnitType(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = updateUnitTypeSchema.safeParse({
    unitTypeId: formData.get("unitTypeId"),
    name: formData.get("name"),
    description: formData.get("description") || undefined,
    maxGuests: formData.get("maxGuests"),
    bedrooms: formData.get("bedrooms"),
    amenities: list(formData, "amenities"),
    status: formData.get("status"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const d = parsed.data;
  const type = await loadType(d.unitTypeId);
  const context = await requirePermission("units.manage", type.property_id);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("unit_types")
    .update({
      name: d.name,
      description: d.description ?? null,
      max_guests: d.maxGuests,
      bedrooms: d.bedrooms,
      amenities: d.amenities,
      status: d.status,
    })
    .eq("id", d.unitTypeId)
    .eq("organization_id", context.organizationId)
    .select("id");
  if (error) return failure(error, "accommodations.type_update_failed", context.organizationId);
  if (!data?.length) return failure({ code: "42501" }, "accommodations.type_update_failed", context.organizationId);
  revalidatePath(`/alojamientos/${d.unitTypeId}`);
  return { done: true };
}

export async function addUnit(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = unitSchema.safeParse({ unitTypeId: formData.get("unitTypeId"), name: formData.get("name") });
  if (!parsed.success) return invalid(parsed.error);
  const type = await loadType(parsed.data.unitTypeId);
  const context = await requirePermission("units.manage", type.property_id);
  const supabase = await createClient();
  let name = parsed.data.name || "";
  if (!name) {
    // No name given: "<type> <next number>", skipping numbers already taken.
    const { data: taken } = await supabase.from("units").select("name").eq("unit_type_id", type.id).is("archived_at", null);
    const used = new Set((taken ?? []).map((u: { name: string }) => u.name));
    let n = used.size + 1;
    while (used.has(`${type.name} ${n}`)) n += 1;
    name = `${type.name} ${n}`.slice(0, 80);
  }
  const { error } = await supabase.from("units").insert({
    organization_id: context.organizationId,
    property_id: type.property_id,
    unit_type_id: type.id,
    name,
  });
  if (error) return failure(error, "accommodations.unit_create_failed", context.organizationId);
  revalidatePath(`/alojamientos/${type.id}`);
  return { done: true };
}

export async function setUnitArchived(formData: FormData): Promise<void> {
  const parsed = idSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) throw new AppError("validation");
  const context = await requirePermission("units.manage");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("units")
    .update({ archived_at: new Date().toISOString() })
    .eq("id", parsed.data.id)
    .eq("organization_id", context.organizationId)
    .select("id, unit_type_id");
  if (error) throw fromDatabaseError(error);
  if (!data?.length) throw new AppError("forbidden");
  revalidatePath("/alojamientos/[id]", "page");
}

export async function setQuota(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = quotaSchema.safeParse({ unitTypeId: formData.get("unitTypeId"), quota: formData.get("quota") });
  if (!parsed.success) return invalid(parsed.error);
  const type = await loadType(parsed.data.unitTypeId);
  const context = await requirePermission("units.manage", type.property_id);
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_pooled_quota", { p_unit_type_id: type.id, p_quota: parsed.data.quota });
  if (error) return failure(error, "accommodations.quota_failed", context.organizationId);
  revalidatePath(`/alojamientos/${type.id}`);
  return { done: true };
}

export async function saveBaseRate(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = baseRateSchema.safeParse({
    unitTypeId: formData.get("unitTypeId"),
    price: formData.get("price")?.toString() ?? "",
    minNights: formData.get("minNights"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const t = await getTranslations("accommodations.errors");
  const priceMinor = parsePriceToMinor(parsed.data.price);
  if (priceMinor === null) return priceError(t);
  const type = await loadType(parsed.data.unitTypeId);
  const context = await requirePermission("rates.manage", type.property_id);
  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("rates")
    .select("id")
    .eq("unit_type_id", type.id)
    .is("period", null)
    .maybeSingle();
  const { error } = existing
    ? await supabase.from("rates").update({ price_minor: priceMinor, min_nights: parsed.data.minNights }).eq("id", existing.id)
    : await supabase.from("rates").insert({
        organization_id: context.organizationId,
        property_id: type.property_id,
        unit_type_id: type.id,
        name: "Base",
        price_minor: priceMinor,
        min_nights: parsed.data.minNights,
      });
  if (error) return failure(error, "accommodations.rate_failed", context.organizationId);
  revalidatePath(`/alojamientos/${type.id}`);
  return { done: true };
}

export async function addSeason(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = seasonSchema.safeParse({
    unitTypeId: formData.get("unitTypeId"),
    name: formData.get("name"),
    from: formData.get("from"),
    to: formData.get("to"),
    price: formData.get("price")?.toString() ?? "",
    minNights: formData.get("minNights"),
  });
  if (!parsed.success) return invalid(parsed.error);
  const t = await getTranslations("accommodations.errors");
  const priceMinor = parsePriceToMinor(parsed.data.price);
  if (priceMinor === null) return priceError(t);
  const type = await loadType(parsed.data.unitTypeId);
  const context = await requirePermission("rates.manage", type.property_id);
  const supabase = await createClient();
  const { error } = await supabase.from("rates").insert({
    organization_id: context.organizationId,
    property_id: type.property_id,
    unit_type_id: type.id,
    name: parsed.data.name,
    // The person enters the last day included; the database stores [from, to + 1).
    period: `[${parsed.data.from},${addDays(parsed.data.to, 1)})`,
    price_minor: priceMinor,
    min_nights: parsed.data.minNights,
  });
  if (error) {
    if (error.message?.includes("rates_no_overlap")) return { error: t("seasonOverlap") };
    return failure(error, "accommodations.season_failed", context.organizationId);
  }
  revalidatePath(`/alojamientos/${type.id}`);
  return { done: true };
}

export async function deleteSeason(formData: FormData): Promise<void> {
  const parsed = idSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) throw new AppError("validation");
  const context = await requirePermission("rates.manage");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("rates")
    .delete()
    .eq("id", parsed.data.id)
    .eq("organization_id", context.organizationId)
    .select("id");
  if (error) throw fromDatabaseError(error);
  if (!data?.length) throw new AppError("forbidden");
  revalidatePath("/alojamientos/[id]", "page");
}

/** `target` is "unit:<id>" for one unit or "type:<id>" for a quantity of a pooled type. */
export async function createBlock(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = blockSchema.safeParse({
    target: formData.get("target"),
    from: formData.get("from"),
    to: formData.get("to"),
    quantity: formData.get("quantity") || undefined,
    reason: formData.get("reason") || undefined,
  });
  if (!parsed.success) return invalid(parsed.error);
  const d = parsed.data;
  const [kind, id] = d.target.split(":");
  if ((kind !== "unit" && kind !== "type") || !idSchema.safeParse({ id }).success) return { error: (await getTranslations("accommodations.errors"))("invalidValue") };

  const context = await requirePermission("availability.manage");
  const supabase = await createClient();
  const checkOut = addDays(d.to, 1);
  const { error } =
    kind === "unit"
      ? await supabase.rpc("create_availability_block", { p_unit_id: id, p_check_in: d.from, p_check_out: checkOut, p_reason: d.reason ?? null })
      : await supabase.rpc("create_pooled_block", { p_unit_type_id: id, p_check_in: d.from, p_check_out: checkOut, p_quantity: d.quantity ?? 1, p_reason: d.reason ?? null });
  if (error) {
    if (error.message?.includes("no_overlap")) return { error: (await getTranslations("accommodations.errors"))("blockOverlap") };
    return failure(error, "calendar.block_failed", context.organizationId);
  }
  revalidatePath("/calendario");
  return { done: true };
}

export async function releaseBlock(formData: FormData): Promise<void> {
  const parsed = idSchema.safeParse({ id: formData.get("id") });
  if (!parsed.success) throw new AppError("validation");
  await requirePermission("availability.manage");
  const supabase = await createClient();
  const { error } = await supabase.rpc("release_availability_block", { p_id: parsed.data.id });
  if (error) throw fromDatabaseError(error);
  revalidatePath("/calendario");
}
