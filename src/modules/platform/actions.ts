"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { brand } from "@/config/brand";
import { requirePlatformOwner } from "@/lib/auth/context";
import { AppError, fromDatabaseError } from "@/lib/errors";
import { isValidSlug, slugify } from "@/lib/slug";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import {
  changePlanSchema, createOrganizationSchema, inviteOwnerSchema, organizationStatusSchema,
  type InviteOwnerState, type OrgFormState,
} from "./schemas";

// Every action: 1. Zod  2. requirePlatformOwner() (single owner, MFA aal2)  3. logic.
// The database checks the same rules again, including the recent-MFA step-up.

/** Critical operations need a code entered in the last 10 minutes. */
function needsStepUp(error: { code?: string; message?: string }, returnTo: string): void {
  if (fromDatabaseError(error).code === "mfa_required") redirect(`/auth/mfa?reauth=1&next=${encodeURIComponent(returnTo)}`);
}

export async function createOrganization(_prev: OrgFormState, formData: FormData): Promise<OrgFormState> {
  const parsed = createOrganizationSchema.safeParse({
    name: formData.get("name"),
    planCode: formData.get("planCode"),
    contactName: formData.get("contactName") ?? "",
    contactEmail: formData.get("contactEmail") ?? "",
  });
  const [t, auth] = [await getTranslations("platform.errors"), await getTranslations("auth.errors")];
  if (!parsed.success) {
    const fieldErrors: OrgFormState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if ((key === "name" || key === "planCode" || key === "contactName" || key === "contactEmail") && !fieldErrors[key]) {
        fieldErrors[key] = key === "contactEmail" ? auth("invalidEmail") : t(issue.message as never);
      }
    }
    return { fieldErrors };
  }
  const slug = slugify(parsed.data.name);
  if (!isValidSlug(slug)) return { fieldErrors: { name: t("nameSlug") } };

  const owner = await requirePlatformOwner();
  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc("platform_create_organization", {
    p_name: parsed.data.name, p_slug: slug, p_plan_code: parsed.data.planCode,
    p_contact_name: parsed.data.contactName, p_contact_email: parsed.data.contactEmail,
  });
  if (error || typeof id !== "string") {
    const app = error ? fromDatabaseError(error) : new AppError("internal");
    if (app.code === "conflict") return { fieldErrors: { name: t("slugTaken") } };
    if (error?.message.includes("unknown_plan")) return { fieldErrors: { planCode: t("planRequired") } };
    logger.error({ event: "platform.create_org_failed", reference: app.reference, userId: owner.userId, code: app.code });
    return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
  }
  logger.info({ event: "platform.org_created", userId: owner.userId, entityType: "organization", entityId: id });
  redirect(`/organizaciones/${id}`);
}

export async function setOrganizationStatus(formData: FormData): Promise<void> {
  const parsed = organizationStatusSchema.safeParse({ organizationId: formData.get("organizationId"), status: formData.get("status") });
  if (!parsed.success) throw new AppError("validation");
  await requirePlatformOwner();
  const back = `/organizaciones/${parsed.data.organizationId}`;
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_set_organization_status", {
    p_organization_id: parsed.data.organizationId, p_status: parsed.data.status,
  });
  if (error) {
    needsStepUp(error, back);
    throw fromDatabaseError(error);
  }
  redirect(back);
}

export async function changePlan(formData: FormData): Promise<void> {
  const parsed = changePlanSchema.safeParse({ organizationId: formData.get("organizationId"), planId: formData.get("planId") });
  if (!parsed.success) throw new AppError("validation");
  await requirePlatformOwner();
  const back = `/organizaciones/${parsed.data.organizationId}`;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("subscriptions").update({ plan_id: parsed.data.planId }).eq("organization_id", parsed.data.organizationId).select("organization_id");
  if (error) {
    needsStepUp(error, back);
    throw fromDatabaseError(error);
  }
  if (!data?.length) throw new AppError("forbidden");
  redirect(back);
}

export async function inviteOwner(_prev: InviteOwnerState, formData: FormData): Promise<InviteOwnerState> {
  const parsed = inviteOwnerSchema.safeParse({ organizationId: formData.get("organizationId"), email: formData.get("email") });
  if (!parsed.success) return { fieldErrors: { email: (await getTranslations("auth.errors"))("invalidEmail") } };

  const owner = await requirePlatformOwner();
  const supabase = await createClient();
  const { data: token, error } = await supabase.rpc("platform_invite_organization_owner", {
    p_organization_id: parsed.data.organizationId, p_email: parsed.data.email,
  });
  if (error || typeof token !== "string") {
    const app = error ? fromDatabaseError(error) : new AppError("internal");
    if (app.code === "conflict") return { error: (await getTranslations("users.errors"))("pending") };
    logger.error({ event: "platform.invite_owner_failed", reference: app.reference, userId: owner.userId, code: app.code });
    return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
  }
  logger.info({ event: "platform.owner_invited", userId: owner.userId, entityType: "organization", entityId: parsed.data.organizationId });
  const local = brand.hosts.app.endsWith(".localhost");
  // The raw token exists only in this response; the database keeps its hash.
  return { link: `${local ? "http" : "https"}://${brand.hosts.app}/auth/invitation/${token}` };
}
