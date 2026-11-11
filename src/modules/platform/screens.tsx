import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getFormatter, getTranslations } from "next-intl/server";
import { buttonClass } from "@/components/ui/button";
import { requirePlatformOwner } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { changePlan, setOrganizationStatus } from "./actions";
import { InviteOwnerForm, NewOrganizationForm } from "./forms";

const statusTone = {
  active: "bg-success-tint text-success",
  suspended: "bg-warning-tint text-warning",
  deactivated: "bg-surface text-muted",
} as const;
type OrgStatus = keyof typeof statusTone;

export async function OrganizationsScreen() {
  await requirePlatformOwner();
  const t = await getTranslations("platform.organizations");
  const supabase = await createClient();
  const [{ data: orgs }, { data: subs }, { data: plans }] = await Promise.all([
    supabase.from("organizations").select("id, name, slug, status").order("name"),
    supabase.from("subscriptions").select("organization_id, plan_id"),
    supabase.from("plans").select("id, name"),
  ]);
  const planOf = new Map((plans ?? []).map((p) => [p.id, p.name]));
  const planByOrg = new Map((subs ?? []).map((s) => [s.organization_id, planOf.get(s.plan_id)]));

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-[15px] text-muted">{t("intro")}</p>
        </div>
        <Link href="/organizaciones/nueva" className={buttonClass("primary")}>{t("new")}</Link>
      </header>
      {!orgs?.length ? (
        <p className="rounded-panel bg-surface p-6 font-medium">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-panel border border-line">
          {orgs.map((o) => (
            <li key={o.id}>
              <Link href={`/organizaciones/${o.id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-surface">
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">{o.name}</span>
                  <span className="text-[13px] text-muted">{planByOrg.get(o.id) ?? "—"}</span>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-[13px] ${statusTone[o.status as OrgStatus]}`}>{t(`status.${o.status as OrgStatus}`)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export async function NewOrganizationScreen() {
  await requirePlatformOwner();
  const t = await getTranslations("platform.organizations.form");
  const supabase = await createClient();
  const { data: plans } = await supabase.from("plans").select("code, name").eq("is_active", true).order("sort_order");
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
      <NewOrganizationForm plans={plans ?? []} />
    </div>
  );
}

export async function OrganizationDetailScreen({ params }: { params: Promise<{ id: string }> }) {
  await requirePlatformOwner();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const t = await getTranslations("platform.organizations.detail");
  const ts = await getTranslations("platform.organizations.status");

  const supabase = await createClient();
  const { data: org } = await supabase.from("organizations").select("id, name, status, contact_name, contact_email").eq("id", id).maybeSingle();
  if (!org) notFound();
  const [{ data: sub }, { data: plans }, { data: usageRows }] = await Promise.all([
    supabase.from("subscriptions").select("plan_id").eq("organization_id", id).maybeSingle(),
    supabase.from("plans").select("id, name").eq("is_active", true).order("sort_order"),
    supabase.rpc("platform_organization_usage", { p_organization_id: id }),
  ]);
  const usage = Array.isArray(usageRows) ? usageRows[0] : null;
  const limit = (used: number, max: number | null) => (max === null ? `${used} · ${t("unlimited")}` : t("of", { used, limit: max }));
  const status = org.status as OrgStatus;

  return (
    <div className="flex flex-col gap-10">
      <Link href="/organizaciones" className="text-sm underline">{t("back")}</Link>
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-[28px] font-semibold tracking-tight">{org.name}</h1>
        <span className={`rounded-full px-2.5 py-1 text-[13px] ${statusTone[status]}`}>{ts(status)}</span>
      </header>
      {org.contact_name || org.contact_email ? (
        <p className="-mt-6 text-[15px] text-muted">{[org.contact_name, org.contact_email].filter(Boolean).join(" · ")}</p>
      ) : null}

      {usage ? (
        <section aria-labelledby="usage" className="flex flex-col gap-3">
          <h2 id="usage" className="text-lg font-semibold">{t("usage")}</h2>
          <dl className="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-panel bg-surface p-4"><dt className="text-[13px] text-muted">{t("properties")}</dt><dd className="text-lg font-semibold">{limit(usage.properties, usage.max_properties)}</dd></div>
            <div className="rounded-panel bg-surface p-4"><dt className="text-[13px] text-muted">{t("users")}</dt><dd className="text-lg font-semibold">{limit(usage.users, usage.max_users)}</dd></div>
            <div className="rounded-panel bg-surface p-4"><dt className="text-[13px] text-muted">{t("pending")}</dt><dd className="text-lg font-semibold">{usage.pending_invitations}</dd></div>
          </dl>
        </section>
      ) : null}

      <section aria-labelledby="plan" className="flex flex-col gap-3">
        <h2 id="plan" className="text-lg font-semibold">{t("subscription")}</h2>
        <form action={changePlan} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="organizationId" value={org.id} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="planId" className="text-sm font-medium">{t("plan")}</label>
            <select id="planId" name="planId" defaultValue={sub?.plan_id} className="min-h-11 rounded-control border border-line bg-background px-3 text-[15px]">
              {(plans ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <button type="submit" className={buttonClass("secondary")}>{t("savePlan")}</button>
        </form>
      </section>

      <section aria-labelledby="status" className="flex flex-col gap-3">
        <h2 id="status" className="text-lg font-semibold">{t("changeStatus")}</h2>
        <p className="max-w-xl text-[15px] text-muted">{t("statusNote")}</p>
        <div className="flex flex-wrap gap-3">
          {status !== "active" ? <StatusButton organizationId={org.id} status="active" label={t("reactivate")} /> : null}
          {status !== "suspended" ? <StatusButton organizationId={org.id} status="suspended" label={t("suspend")} /> : null}
          {status !== "deactivated" ? <StatusButton organizationId={org.id} status="deactivated" label={t("deactivate")} /> : null}
        </div>
      </section>

      <section aria-labelledby="invite" className="flex flex-col gap-3">
        <h2 id="invite" className="text-lg font-semibold">{t("inviteOwner")}</h2>
        <p className="max-w-xl text-[15px] text-muted">{t("inviteHint")}</p>
        <InviteOwnerForm organizationId={org.id} />
      </section>
    </div>
  );
}

function StatusButton({ organizationId, status, label }: { organizationId: string; status: OrgStatus; label: string }) {
  return (
    <form action={setOrganizationStatus}>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="status" value={status} />
      <button type="submit" className={buttonClass("secondary")}>{label}</button>
    </form>
  );
}

export async function PlansScreen() {
  await requirePlatformOwner();
  const t = await getTranslations("platform.plans");
  const format = await getFormatter();
  const supabase = await createClient();
  const [{ data: plans }, { data: features }] = await Promise.all([
    supabase.from("plans").select("id, name, description, price_minor, currency").eq("is_active", true).order("sort_order"),
    supabase.from("plan_features").select("plan_id, key, value"),
  ]);
  const known = ["max_properties", "max_units", "max_users", "max_custom_domains"] as const;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-[15px] text-muted">{t("intro")}</p>
      </header>
      <ul className="grid gap-4 md:grid-cols-3">
        {(plans ?? []).map((p) => (
          <li key={p.id} className="flex flex-col gap-4 rounded-panel border border-line p-5">
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">{p.name}</h2>
              {p.description ? <p className="text-[15px] text-muted">{p.description}</p> : null}
            </div>
            <p className="text-[15px]">
              <span className="text-muted">{t("price")}: </span>
              {p.price_minor > 0 ? format.number(p.price_minor / 100, { style: "currency", currency: p.currency.trim() }) : t("free")}
            </p>
            <dl className="flex flex-col gap-1 text-[15px]">
              {known.map((key) => {
                const value = (features ?? []).find((f) => f.plan_id === p.id && f.key === key)?.value;
                return value === undefined ? null : (
                  <div key={key} className="flex justify-between gap-3"><dt className="text-muted">{t(`limit.${key}`)}</dt><dd className="font-medium">{String(value)}</dd></div>
                );
              })}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

export async function AuditScreen() {
  await requirePlatformOwner();
  const t = await getTranslations("platform.audit");
  const format = await getFormatter();
  const supabase = await createClient();
  const [{ data: rows }, { data: orgs }] = await Promise.all([
    supabase.from("audit_log").select("id, occurred_at, actor_type, organization_id, action, entity_type").order("occurred_at", { ascending: false }).limit(100),
    supabase.from("organizations").select("id, name"),
  ]);
  const orgName = new Map((orgs ?? []).map((o) => [o.id, o.name]));

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-[15px] text-muted">{t("intro")}</p>
      </header>
      {!rows?.length ? (
        <p className="rounded-panel bg-surface p-6 font-medium">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-panel border border-line">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">{r.action} · {r.entity_type}</span>
                <span className="text-[13px] text-muted">
                  {t(`actor.${r.actor_type as "platform_owner" | "member" | "system"}`)} · {r.organization_id ? orgName.get(r.organization_id) ?? "—" : t("platform")}
                </span>
              </div>
              <time dateTime={r.occurred_at} className="text-[13px] text-muted">
                {format.dateTime(new Date(r.occurred_at), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
              </time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
