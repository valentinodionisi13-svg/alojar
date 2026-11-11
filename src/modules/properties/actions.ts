"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/auth/context";
import { AppError, fromDatabaseError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { isValidSlug, slugify } from "@/lib/slug";
import { createPropertySchema, setStatusSchema, depositSchema, type PropertyFormState } from "./schemas";

export async function createProperty(_prev: PropertyFormState, formData: FormData): Promise<PropertyFormState> {
  // 1. Validate.
  const parsed = createPropertySchema.safeParse({ name: formData.get("name"), currency: formData.get("currency") });
  const t = await getTranslations("properties.errors");
  if (!parsed.success) {
    const fieldErrors: PropertyFormState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if ((key === "name" || key === "currency") && !fieldErrors[key]) fieldErrors[key] = t(issue.message as never);
    }
    return { fieldErrors };
  }
  const slug = slugify(parsed.data.name);
  if (!isValidSlug(slug)) return { fieldErrors: { name: t("nameSlug") } };

  // 2. Authorize. The organization comes from the session, never from the form.
  const context = await requirePermission("properties.manage");

  // 3. Logic. RLS and the plan-limit trigger check again in the database.
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("properties")
    .insert({ organization_id: context.organizationId, name: parsed.data.name, slug, currency: parsed.data.currency })
    .select("id")
    .single();
  if (error) {
    const app = fromDatabaseError(error);
    if (app.code === "conflict") return { fieldErrors: { name: t("duplicate") } };
    if (app.code === "plan_limit_reached") return { error: (await getTranslations("errors"))("planLimitReached") };
    logger.error({ event: "properties.create_failed", reference: app.reference, organizationId: context.organizationId, code: app.code });
    return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
  }
  logger.info({ event: "properties.created", organizationId: context.organizationId, entityType: "property", entityId: data.id });
  redirect("/propiedades");
}

export async function setPropertyStatus(formData: FormData): Promise<void> {
  const parsed = setStatusSchema.safeParse({ propertyId: formData.get("propertyId"), status: formData.get("status") });
  if (!parsed.success) throw new AppError("validation");

  const context = await requirePermission("properties.manage", parsed.data.propertyId);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("properties")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.propertyId)
    .eq("organization_id", context.organizationId)
    .select("id");
  if (error) throw fromDatabaseError(error);
  // RLS filters rows silently: no row back means the change did not happen.
  if (!data?.length) throw new AppError("forbidden");
  redirect("/propiedades");
}

export async function setDepositPercent(formData: FormData): Promise<void> {
  const parsed = depositSchema.safeParse({ propertyId: formData.get("propertyId"), percent: formData.get("percent") });
  if (!parsed.success) throw new AppError("validation");

  const context = await requirePermission("properties.manage", parsed.data.propertyId);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("properties")
    .update({ deposit_percent: parsed.data.percent })
    .eq("id", parsed.data.propertyId)
    .eq("organization_id", context.organizationId)
    .select("id");
  if (error) throw fromDatabaseError(error);
  if (!data?.length) throw new AppError("forbidden");
  redirect("/propiedades");
}
