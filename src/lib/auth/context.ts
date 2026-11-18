import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AppError, newReference } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isSessionGone } from "./session-errors";
import { isPermission, type Permission } from "@/modules/access";

export type MemberContext = {
  userId: string;
  organizationId: string;
  membershipId: string;
  roleId: string;
  allProperties: boolean;
  permissions: ReadonlySet<Permission>;
};

/**
 * What the session says about the caller. Three different situations must never be confused:
 * - "no_session": nobody is signed in (or the session is no longer valid): send them to sign-in.
 * - "no_membership": signed in, and the lookup SUCCEEDED, but the account belongs to no organization.
 * - "error": the lookup itself failed (Supabase down, timeout, rate limit). We know nothing about the account, so we
 *   neither grant access nor claim the account has no organization. `reference` links the log entry.
 */
export type MemberResolution =
  | { status: "member"; context: MemberContext }
  | { status: "no_session" }
  | { status: "no_membership"; email?: string }
  | { status: "error"; reference: string };

function lookupFailed(step: "user" | "membership" | "permissions", error: { code?: string; status?: number }): MemberResolution {
  const reference = newReference();
  logger.error({ event: "auth.member_lookup_failed", area: step, code: String(error.code ?? error.status ?? "unknown"), reference });
  return { status: "error", reference };
}

/**
 * Who is calling, resolved from the session only. The organization is NEVER read from request input.
 * Cached per request: the layout and the screens share one lookup.
 */
export const resolveMemberContext = cache(async (): Promise<MemberResolution> => {
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError) return isSessionGone(userError) ? { status: "no_session" } : lookupFailed("user", userError);
  if (!user) return { status: "no_session" };

  const { data: membership, error: membershipError } = await supabase
    .from("memberships")
    .select("id, organization_id, role_id, all_properties, status")
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();
  if (membershipError) return lookupFailed("membership", membershipError);
  if (!membership) return { status: "no_membership", email: user.email ?? undefined };

  const { data: keys, error: permissionsError } = await supabase.rpc("my_permissions");
  if (permissionsError) return lookupFailed("permissions", permissionsError);
  const permissions = new Set<Permission>(((keys as string[] | null) ?? []).filter(isPermission));

  return {
    status: "member",
    context: {
      userId: user.id,
      organizationId: membership.organization_id,
      membershipId: membership.id,
      roleId: membership.role_id,
      allProperties: membership.all_properties,
      permissions,
    },
  };
});

/**
 * Member context for screens and actions that already sit behind the panel layout. Null means "not a member"
 * (no session, or no organization). A failed lookup is NOT null: it throws, so the caller can never read a temporary
 * outage as "this account has no organization" or as "anonymous".
 */
export async function getMemberContext(): Promise<MemberContext | null> {
  const resolution = await resolveMemberContext();
  if (resolution.status === "error") throw new AppError("internal", "member_lookup_failed", { reference: resolution.reference });
  return resolution.status === "member" ? resolution.context : null;
}

export async function requireMember(): Promise<MemberContext> {
  const context = await getMemberContext();
  if (!context) throw new AppError("unauthenticated");
  return context;
}

/**
 * First line of every server action. When a property is involved, also checks
 * the caller can reach it. The database enforces the same rules again (RLS).
 */
export async function requirePermission(permission: Permission, propertyId?: string): Promise<MemberContext> {
  const context = await requireMember();
  if (!context.permissions.has(permission)) throw new AppError("forbidden");
  if (propertyId) {
    const supabase = await createClient();
    const { data } = await supabase.from("properties").select("id").eq("id", propertyId).maybeSingle();
    if (!data) throw new AppError("forbidden");
  }
  return context;
}

/**
 * Gate for the platform (Super Admin) area. The single owner is identified by
 * user id in the database and must hold an MFA-verified session. Anyone else
 * gets a 404: the area does not reveal that it exists.
 */
export const requirePlatformOwner = cache(async (): Promise<{ userId: string }> => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) notFound();

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2") notFound();

  // RLS only returns this row to the owner itself.
  const { data: owner } = await supabase.from("platform_owner").select("user_id").maybeSingle();
  if (!owner || owner.user_id !== user.id) notFound();

  return { userId: user.id };
});
