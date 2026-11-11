"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/auth/context";
import { AppError, fromDatabaseError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { accessSchema, inviteSchema, memberRoleSchema, memberStatusSchema, type AccessState, type InviteState } from "./schemas";

export async function inviteUser(_prev: InviteState, formData: FormData): Promise<InviteState> {
  // 1. Validate.
  const parsed = inviteSchema.safeParse({
    email: formData.get("email"),
    roleId: formData.get("roleId"),
    allProperties: formData.get("allProperties") === "on",
    propertyIds: formData.getAll("propertyIds").map(String),
  });
  if (!parsed.success) {
    const [authErrors, userErrors] = [await getTranslations("auth.errors"), await getTranslations("users.errors")];
    const fieldErrors: InviteState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0];
      if (key !== "email" && key !== "roleId" && key !== "propertyIds") continue;
      if (fieldErrors[key]) continue;
      fieldErrors[key] = key === "email" ? authErrors("invalidEmail") : userErrors(issue.message as never);
    }
    return { fieldErrors };
  }

  // 2. Authorize. The organization is the caller's own; the database re-checks everything.
  const context = await requirePermission("users.manage");
  const t = await getTranslations("users.errors");

  // 3. Logic.
  const supabase = await createClient();
  const { data: token, error } = await supabase.rpc("create_invitation", {
    p_email: parsed.data.email,
    p_role_id: parsed.data.roleId,
    p_all_properties: parsed.data.allProperties,
    p_property_ids: parsed.data.propertyIds,
  });
  if (error || typeof token !== "string") {
    const message = error?.message ?? "";
    if (message.includes("role_not_assignable")) return { error: t("roleNotAssignable") };
    if (message.includes("property_not_accessible")) return { error: t("propertyNotAccessible") };
    const app = error ? fromDatabaseError(error) : new AppError("internal");
    if (app.code === "conflict") return { error: t("pending") };
    if (app.code === "plan_limit_reached") return { error: (await getTranslations("errors"))("planLimitReached") };
    logger.error({ event: "users.invite_failed", reference: app.reference, organizationId: context.organizationId, code: app.code });
    return { error: (await getTranslations("errors"))("generic", { reference: app.reference }) };
  }

  logger.info({ event: "users.invited", organizationId: context.organizationId });
  const host = (await headers()).get("host") ?? "";
  const proto = host.startsWith("localhost") || host.includes(".localhost") ? "http" : "https";
  // The raw token exists only in this response; the database keeps its hash.
  return { link: `${proto}://${host}/auth/invitation/${token}` };
}

export async function setMemberRole(formData: FormData): Promise<void> {
  const parsed = memberRoleSchema.safeParse({ membershipId: formData.get("membershipId"), roleId: formData.get("roleId") });
  if (!parsed.success) throw new AppError("validation");
  const context = await requirePermission("users.manage");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("memberships")
    .update({ role_id: parsed.data.roleId })
    .eq("id", parsed.data.membershipId)
    .eq("organization_id", context.organizationId)
    .select("id");
  if (error) throw fromDatabaseError(error);
  // RLS filters rows silently: no row back means the change did not happen.
  if (!data?.length) throw new AppError("forbidden");
  redirect("/usuarios");
}

export async function setMemberStatus(formData: FormData): Promise<void> {
  const parsed = memberStatusSchema.safeParse({ membershipId: formData.get("membershipId"), status: formData.get("status") });
  if (!parsed.success) throw new AppError("validation");
  const context = await requirePermission("users.manage");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("memberships")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.membershipId)
    .eq("organization_id", context.organizationId)
    .select("id");
  if (error) throw fromDatabaseError(error);
  // RLS filters rows silently: no row back means the change did not happen.
  if (!data?.length) throw new AppError("forbidden");
  redirect("/usuarios");
}

export async function setMemberAccess(_prev: AccessState, formData: FormData): Promise<AccessState> {
  const parsed = accessSchema.safeParse({
    membershipId: formData.get("membershipId"),
    allProperties: formData.get("allProperties") === "on",
    propertyIds: formData.getAll("propertyIds").map(String),
  });
  const t = await getTranslations("users.errors");
  if (!parsed.success) return { error: t("propertiesRequired") };

  const context = await requirePermission("users.manage");
  const supabase = await createClient();
  const { membershipId, allProperties, propertyIds } = parsed.data;
  const fail = async (error: { code?: string; message?: string }) => {
    const app = fromDatabaseError(error);
    logger.error({ event: "users.access_failed", reference: app.reference, organizationId: context.organizationId, code: app.code });
    return { error: (await getTranslations("errors"))(app.code === "forbidden" ? "forbidden" : "generic", { reference: app.reference }) };
  };

  // Order matters: add first, narrow last, so a failure midway never leaves the
  // person with LESS access than before the change (RLS checks each step).
  if (propertyIds.length) {
    const { error } = await supabase
      .from("property_access")
      .upsert(
        propertyIds.map((property_id) => ({ organization_id: context.organizationId, membership_id: membershipId, property_id })),
        { onConflict: "membership_id,property_id", ignoreDuplicates: true },
      );
    if (error) return fail(error);
  }
  const { data: flagRows, error: flagError } = await supabase
    .from("memberships")
    .update({ all_properties: allProperties })
    .eq("id", membershipId)
    .eq("organization_id", context.organizationId)
    .select("id");
  if (flagError) return fail(flagError);
  if (!flagRows?.length) return fail({ code: "42501" });

  const keep = allProperties ? [] : propertyIds;
  let del = supabase.from("property_access").delete().eq("membership_id", membershipId).eq("organization_id", context.organizationId);
  if (keep.length) del = del.not("property_id", "in", `(${keep.join(",")})`);
  const { error: delError } = await del;
  if (delError) return fail(delError);

  return { saved: true };
}
