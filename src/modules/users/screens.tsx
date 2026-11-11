import { notFound } from "next/navigation";
import { z } from "zod";
import { getFormatter, getTranslations } from "next-intl/server";
import { getMemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { setMemberRole, setMemberStatus } from "./actions";
import Link from "next/link";
import { AccessForm, InviteForm } from "./forms";

export async function UsersScreen() {
  const context = await getMemberContext();
  if (!context?.permissions.has("users.manage")) notFound();
  const t = await getTranslations("users");
  const format = await getFormatter();

  const supabase = await createClient();
  const [{ data: members }, { data: roles }, { data: invitations }, { data: properties }] = await Promise.all([
    supabase.from("memberships").select("id, user_id, role_id, all_properties, status").order("created_at"),
    supabase.from("roles").select("id, key, name, is_system").order("name"),
    supabase.from("invitations").select("id, email, role_id, expires_at").is("accepted_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }),
    supabase.from("properties").select("id, name").is("archived_at", null).order("name"),
  ]);
  const userIds = (members ?? []).map((m) => m.user_id);
  const { data: profiles } = userIds.length
    ? await supabase.from("profiles").select("user_id, full_name, email").in("user_id", userIds)
    : { data: [] };
  const profileOf = new Map((profiles ?? []).map((p) => [p.user_id, p]));
  // System roles are stored in English; the interface shows the Spanish label.
  const labelOf = (r: { key: string; name: string; is_system: boolean }) =>
    r.is_system && r.key in { owner: 1, admin: 1, receptionist: 1, staff: 1 } ? t(`roles.${r.key as "owner" | "admin" | "receptionist" | "staff"}`) : r.name;
  const roleOptions = (roles ?? []).map((r) => ({ id: r.id, name: labelOf(r) }));
  const roleName = new Map(roleOptions.map((r) => [r.id, r.name]));

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-[15px] text-muted">{t("intro")}</p>
      </header>

      <section aria-labelledby="members" className="flex flex-col gap-3">
        <h2 id="members" className="text-lg font-semibold">{t("members")}</h2>
        <ul className="flex flex-col divide-y divide-line rounded-panel border border-line">
          {(members ?? []).map((m) => {
            const profile = profileOf.get(m.user_id);
            const self = m.user_id === context.userId;
            return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">{profile?.full_name ?? t("noName")}</span>
                  <span className="truncate text-[13px] text-muted">{profile?.email}</span>
                  <span className="text-[13px] text-muted">
                    {roleName.get(m.role_id)} · {m.all_properties ? t("scope.all") : t("scope.some")}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className={`rounded-full px-2.5 py-1 text-[13px] ${m.status === "active" ? "bg-success-tint text-success" : "bg-surface text-muted"}`}>
                    {t(`status.${m.status as "active" | "disabled"}`)}
                  </span>
                  {!self ? (
                    <>
                      <form action={setMemberRole} className="flex items-center gap-2">
                        <input type="hidden" name="membershipId" value={m.id} />
                        <select name="roleId" defaultValue={m.role_id} aria-label={t("changeRole")} className="min-h-11 rounded-control border border-line bg-background px-2 text-sm">
                          {roleOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                        <button type="submit" className="min-h-11 px-2 text-sm underline">{t("saveRole")}</button>
                      </form>
                      <Link href={`/usuarios/${m.id}`} className="flex min-h-11 items-center px-2 text-sm underline">{t("access.link")}</Link>
                      <form action={setMemberStatus}>
                        <input type="hidden" name="membershipId" value={m.id} />
                        <input type="hidden" name="status" value={m.status === "active" ? "disabled" : "active"} />
                        <button type="submit" className="min-h-11 px-2 text-sm underline">{m.status === "active" ? t("disable") : t("enable")}</button>
                      </form>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {invitations?.length ? (
        <section aria-labelledby="pending" className="flex flex-col gap-3">
          <h2 id="pending" className="text-lg font-semibold">{t("invitations")}</h2>
          <ul className="flex flex-col divide-y divide-line rounded-panel border border-line">
            {invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{i.email}</span>
                  <span className="text-[13px] text-muted">{roleName.get(i.role_id)}</span>
                </div>
                <span className="text-[13px] text-muted">
                  {t("expiresOn", { date: format.dateTime(new Date(i.expires_at), { day: "numeric", month: "long" }) })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="invite" className="flex flex-col gap-4">
        <h2 id="invite" className="text-lg font-semibold">{(await getTranslations("users.invite"))("title")}</h2>
        <InviteForm roles={roleOptions} properties={properties ?? []} />
      </section>
    </div>
  );
}

export async function AccessScreen({ params }: { params: Promise<{ membershipId: string }> }) {
  const context = await getMemberContext();
  if (!context?.permissions.has("users.manage")) notFound();
  const { membershipId } = await params;
  if (!z.uuid().safeParse(membershipId).success) notFound();
  const t = await getTranslations("users");

  const supabase = await createClient();
  const { data: membership } = await supabase
    .from("memberships").select("id, user_id, all_properties").eq("id", membershipId).maybeSingle();
  if (!membership) notFound();
  const [{ data: profile }, { data: access }, { data: properties }] = await Promise.all([
    supabase.from("profiles").select("full_name, email").eq("user_id", membership.user_id).maybeSingle(),
    supabase.from("property_access").select("property_id").eq("membership_id", membershipId),
    supabase.from("properties").select("id, name").is("archived_at", null).order("name"),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <Link href="/usuarios" className="text-sm underline">{t("access.back")}</Link>
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("access.title", { name: profile?.full_name ?? profile?.email ?? t("noName") })}</h1>
        <p className="text-[15px] text-muted">{t("access.intro")}</p>
      </header>
      <AccessForm
        membershipId={membership.id}
        properties={(properties ?? []).map((p) => ({ id: p.id, name: p.name }))}
        selected={(access ?? []).map((a) => a.property_id)}
        allProperties={membership.all_properties}
      />
    </div>
  );
}
