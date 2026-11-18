"use server";

import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { brand } from "@/config/brand";
import { requirePlatformOwner } from "@/lib/auth/context";
import { AppError, fromDatabaseError } from "@/lib/errors";
import { isValidSlug, slugify } from "@/lib/slug";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { endAllSessions } from "@/lib/supabase/sign-out-global";
import {
  changePlanSchema, createOrganizationSchema, inviteOwnerSchema, organizationStatusSchema,
  recordPaymentSchema, reversePaymentSchema, saveNotesSchema,
  type InviteOwnerState, type NotesFormState, type OrgFormState, type PaymentFormState,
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

/** Records a monthly payment collected outside the platform. Asks for a fresh code every time. */
export async function recordPayment(_prev: PaymentFormState, formData: FormData): Promise<PaymentFormState> {
  const parsed = recordPaymentSchema.safeParse({
    organizationId: formData.get("organizationId"),
    amountMinor: formData.get("amount"),
    paidAt: formData.get("paidAt"),
    method: formData.get("method"),
  });
  const t = await getTranslations("platform.errors");
  if (!parsed.success) {
    const fieldErrors: PaymentFormState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] === "amountMinor" ? "amount" : issue.path[0];
      if ((key === "amount" || key === "paidAt" || key === "method") && !fieldErrors[key]) {
        fieldErrors[key] = t(issue.message as never);
      }
    }
    return fieldErrors && Object.keys(fieldErrors).length ? { fieldErrors } : { error: t("notFound") };
  }

  const owner = await requirePlatformOwner();
  const back = `/organizaciones/${parsed.data.organizationId}`;
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_record_payment", {
    p_organization_id: parsed.data.organizationId, p_amount_minor: parsed.data.amountMinor,
    p_paid_at: parsed.data.paidAt, p_method: parsed.data.method,
  });
  if (error) {
    needsStepUp(error, back);
    if (error.message.includes("invalid_date")) return { fieldErrors: { paidAt: t("dateInvalid") } };
    if (error.message.includes("organization_not_found")) return { error: t("notFound") };
    const app = fromDatabaseError(error);
    logger.error({ event: "platform.record_payment_failed", reference: app.reference, userId: owner.userId, code: app.code });
    return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
  }
  // Amounts are billing data: the log keeps only the ids.
  logger.info({ event: "platform.payment_recorded", userId: owner.userId, entityType: "organization", entityId: parsed.data.organizationId });
  redirect(back);
}

/** Corrects a mistaken payment with a reversing entry. Asks for a fresh code every time. */
export async function reversePayment(formData: FormData): Promise<void> {
  const parsed = reversePaymentSchema.safeParse({ organizationId: formData.get("organizationId"), paymentId: formData.get("paymentId") });
  if (!parsed.success) redirect("/organizaciones");

  const owner = await requirePlatformOwner();
  const back = `/organizaciones/${parsed.data.organizationId}`;
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_reverse_payment", { p_payment_id: parsed.data.paymentId });
  if (error) {
    needsStepUp(error, back);
    // Already reversed, a reversal, or unknown: the page reloads and shows the real state.
    if (!/payment_(already_reversed|is_reversal|not_found)/.test(error.message)) {
      const app = fromDatabaseError(error);
      logger.error({ event: "platform.reverse_payment_failed", reference: app.reference, userId: owner.userId, code: app.code });
    }
    redirect(back);
  }
  logger.info({ event: "platform.payment_reversed", userId: owner.userId, entityType: "organization", entityId: parsed.data.organizationId });
  redirect(back);
}

export async function saveOrganizationNotes(_prev: NotesFormState, formData: FormData): Promise<NotesFormState> {
  const parsed = saveNotesSchema.safeParse({ organizationId: formData.get("organizationId"), notes: formData.get("notes") ?? "" });
  const t = await getTranslations("platform.errors");
  if (!parsed.success) return { error: t("notesLong") };

  const owner = await requirePlatformOwner();
  const back = `/organizaciones/${parsed.data.organizationId}`;
  const supabase = await createClient();
  // Private to the platform owner: kept apart from subscriptions, which organization owners can read.
  const { error } = await supabase.rpc("platform_save_notes", { p_organization_id: parsed.data.organizationId, p_notes: parsed.data.notes ?? "" });
  if (error) {
    needsStepUp(error, back);
    if (error.message.includes("organization_not_found")) return { error: t("notFound") };
    const app = fromDatabaseError(error);
    logger.error({ event: "platform.save_notes_failed", reference: app.reference, userId: owner.userId, code: app.code });
    return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
  }
  logger.info({ event: "platform.notes_saved", userId: owner.userId, entityType: "organization", entityId: parsed.data.organizationId });
  return { saved: true };
}

/**
 * Sign-out of the administrative area (`admin.`). GLOBAL on purpose: it ends every session of the owner account on every
 * device, exactly as before Stage A. It needs no permission check (signing out is always allowed) and the organization
 * panel never uses it. Only this module may import `endAllSessions` (ESLint).
 */
export async function signOutPlatform(): Promise<void> {
  const supabase = await createClient();
  await endAllSessions(supabase);
  redirect("/auth/login");
}
