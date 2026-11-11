import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AppError } from "@/lib/errors";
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
 * Who is calling, resolved from the session only. The organization is NEVER
 * read from request input. Returns null when there is no active membership.
 */
export const getMemberContext = cache(async (): Promise<MemberContext | null> => {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: membership } = await supabase
    .from("memberships")
    .select("id, organization_id, role_id, all_properties, status")
    .eq("user_id", user.id)
    .eq("status", "active")
    .maybeSingle();
  if (!membership) return null;

  const { data: keys } = await supabase.rpc("my_permissions");
  const permissions = new Set<Permission>(((keys as string[] | null) ?? []).filter(isPermission));

  return {
    userId: user.id,
    organizationId: membership.organization_id,
    membershipId: membership.id,
    roleId: membership.role_id,
    allProperties: membership.all_properties,
    permissions,
  };
});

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
