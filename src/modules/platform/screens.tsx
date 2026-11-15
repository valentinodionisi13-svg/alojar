import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getFormatter, getTranslations } from "next-intl/server";
import { Button, buttonClass } from "@/components/ui/button";
import { requirePlatformOwner } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { changePlan, reversePayment, setOrganizationStatus } from "./actions";
import {
  firstRow, minorToInput, needsAttention, paymentTone, sortByAttention, todayInArgentina,
  type DashboardRow, type OverviewRow,
} from "./billing";
import { InviteOwnerForm, NewOrganizationForm, OrganizationNotesForm, RecordPaymentForm } from "./forms";

const statusTone = {
  active: "bg-success-tint text-success",
  suspended: "bg-warning-tint text-warning",
  deactivated: "bg-glass-soft text-muted",
} as const;
type OrgStatus = keyof typeof statusTone;

export async function OrganizationsScreen() {
  await requirePlatformOwner();
  const t = await getTranslations("platform.organizations");
  const format = await getFormatter();
  const supabase = await createClient();
  const { data } = await supabase.rpc("platform_organizations_overview");
  const orgs = sortByAttention((data ?? []) as OverviewRow[]);
  const money = (minor: number, currency: string) =>
    format.number(minor / 100, { style: "currency", currency, maximumFractionDigits: 0 });
  const day = (iso: string) => format.dateTime(new Date(`${iso}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-[15px] text-muted">{t("intro")}</p>
        </div>
        <Link href="/organizaciones/nueva" className={buttonClass("primary")}>{t("new")}</Link>
      </header>
      {!orgs.length ? (
        <p className="glass-soft rounded-panel p-6 font-medium">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line glass rounded-panel">
          {orgs.map((o) => (
            <li key={o.organization_id}>
              <Link href={`/organizaciones/${o.organization_id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-glass-hover">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-medium">{o.name}</span>
                  <span className="text-[13px] text-muted">
                    {[o.plan_name, o.price_minor ? t("perMonth", { price: money(o.price_minor, o.currency ?? "ARS") }) : null].filter(Boolean).join(" · ") || "—"}
                  </span>
                  <span className="text-[13px] text-muted">
                    {o.max_properties === null
                      ? t("usageLineUnlimited", { properties: o.properties, units: o.units, users: o.users })
                      : t("usageLine", { properties: o.properties, propertiesMax: o.max_properties, units: o.units, users: o.users })}
                  </span>
                </div>
                <div className="flex flex-col items-start gap-1 sm:items-end">
                  <span className={`rounded-full px-2.5 py-1 text-[13px] ${paymentTone[o.payment_state]}`}>{t(`payment.${o.payment_state}`)}</span>
                  {o.period_end ? (
                    <span className="text-[13px] text-muted">
                      {t(o.payment_state === "overdue" ? "overdueSince" : "paidUntil", { date: day(o.period_end) })}
                    </span>
                  ) : null}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Stat({ label, value, hint, big = false, tone }: { label: string; value: string | number; hint?: string; big?: boolean; tone?: string }) {
  return (
    <div className="flex flex-col gap-1 glass-soft rounded-panel p-4">
      <dt className="text-[13px] text-muted">{label}</dt>
      <dd className={`${big ? "text-[32px]" : "text-2xl"} font-semibold tracking-tight ${tone ?? ""}`}>{value}</dd>
      {hint ? <p className="text-[13px] text-muted">{hint}</p> : null}
    </div>
  );
}

export async function DashboardScreen() {
  await requirePlatformOwner();
  const t = await getTranslations("platform.dashboard");
  const to = await getTranslations("platform.organizations");
  const format = await getFormatter();
  const supabase = await createClient();
  const [{ data: summary }, { data: overview }] = await Promise.all([
    supabase.rpc("platform_dashboard"),
    supabase.rpc("platform_organizations_overview"),
  ]);
  const d = firstRow<DashboardRow>(summary);
  const pending = sortByAttention((overview ?? []) as OverviewRow[]).filter((o) => needsAttention(o.payment_state));
  const money = (minor: number) => format.number(minor / 100, { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
  const other = d
    ? [d.organizations_suspended ? t("suspendedCount", { count: d.organizations_suspended }) : null,
       d.organizations_deactivated ? t("deactivatedCount", { count: d.organizations_deactivated }) : null].filter(Boolean).join(" · ")
    : "";

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="max-w-2xl text-[15px] text-muted">{t("intro")}</p>
      </header>
      {d ? (
        <>
          <section aria-labelledby="money" className="flex flex-col gap-3">
            <h2 id="money" className="text-lg font-semibold">{t("money")}</h2>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Stat big label={t("expected")} value={money(Number(d.expected_monthly_minor))} hint={t("expectedHint")} />
              <Stat big label={t("collected")} value={money(Number(d.collected_30d_minor))} hint={t("collectedHint")} />
            </dl>
          </section>

          <section aria-labelledby="billing" className="flex flex-col gap-3">
            <h2 id="billing" className="text-lg font-semibold">{t("billing")}</h2>
            <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <Stat label={t("paid")} value={d.paid} tone="text-success" />
              <Stat label={t("overdue")} value={d.overdue} tone={d.overdue ? "text-danger" : undefined} />
              <Stat label={t("unpaid")} value={d.unpaid} tone={d.unpaid ? "text-warning" : undefined} />
              <Stat label={t("trial")} value={d.trial} />
            </dl>
          </section>

          <section aria-labelledby="usage" className="flex flex-col gap-3">
            <h2 id="usage" className="text-lg font-semibold">{t("usage")}</h2>
            <dl className="grid grid-cols-2 gap-4 lg:grid-cols-3">
              <Stat label={t("organizations")} value={d.organizations_active} hint={other || undefined} />
              <Stat label={t("properties")} value={d.properties} />
              <Stat label={t("units")} value={d.units} />
              <Stat label={t("users")} value={d.users} />
              <Stat label={t("sites")} value={d.sites_published} />
              <Stat label={t("bookings")} value={d.bookings_30d} />
            </dl>
          </section>
        </>
      ) : null}

      <section aria-labelledby="attention" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="attention" className="text-lg font-semibold">{t("attention")}</h2>
          <p className="text-[15px] text-muted">{t("attentionIntro")}</p>
        </div>
        {!pending.length ? (
          <p className="glass-soft rounded-panel p-5 font-medium">{t("attentionEmpty")}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line glass rounded-panel">
            {pending.slice(0, 8).map((o) => (
              <li key={o.organization_id}>
                <Link href={`/organizaciones/${o.organization_id}`} className="flex min-h-14 flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-glass-hover">
                  <span className="font-medium">{o.name}</span>
                  <span className={`rounded-full px-2.5 py-1 text-[13px] ${paymentTone[o.payment_state]}`}>{to(`payment.${o.payment_state}`)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link href="/organizaciones" className="text-sm underline">{t("seeAll")}</Link>
      </section>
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
  const tn = await getTranslations("platform.organizations.detail.notes");

  const supabase = await createClient();
  const { data: org } = await supabase.from("organizations").select("id, name, status, contact_name, contact_email").eq("id", id).maybeSingle();
  if (!org) notFound();
  const [{ data: sub }, { data: plans }, { data: usageRows }, { data: overview }, { data: payments }, { data: noteRow }] = await Promise.all([
    supabase.from("subscriptions").select("plan_id").eq("organization_id", id).maybeSingle(),
    supabase.from("plans").select("id, name").eq("is_active", true).order("sort_order"),
    supabase.rpc("platform_organization_usage", { p_organization_id: id }),
    supabase.rpc("platform_organizations_overview"),
    supabase.rpc("platform_organization_payments", { p_organization_id: id }),
    supabase.from("platform_organization_notes").select("notes").eq("organization_id", id).maybeSingle(),
  ]);
  const usage = Array.isArray(usageRows) ? usageRows[0] : null;
  const billing = ((overview ?? []) as OverviewRow[]).find((r) => r.organization_id === id);
  const format = await getFormatter();
  const tp = await getTranslations("platform.organizations.detail.payments");
  const tstate = await getTranslations("platform.organizations.payment");
  const money = (minor: number, currency = "ARS") => format.number(minor / 100, { style: "currency", currency, maximumFractionDigits: 0 });
  const day = (iso: string) => format.dateTime(new Date(`${iso}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const history = ((payments ?? []) as { id: string; paid_at: string; amount_minor: number; currency: string; method: string; reversed_on: string | null; is_reversal: boolean }[]).filter((h) => !h.is_reversal);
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
          <dl className="grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="glass-soft rounded-panel p-4"><dt className="text-[13px] text-muted">{t("properties")}</dt><dd className="text-lg font-semibold">{limit(usage.properties, usage.max_properties)}</dd></div>
            <div className="glass-soft rounded-panel p-4"><dt className="text-[13px] text-muted">{t("unitsLabel")}</dt><dd className="text-lg font-semibold">{billing ? limit(billing.units, billing.max_units) : "—"}</dd></div>
            <div className="glass-soft rounded-panel p-4"><dt className="text-[13px] text-muted">{t("users")}</dt><dd className="text-lg font-semibold">{limit(usage.users, usage.max_users)}</dd></div>
            <div className="glass-soft rounded-panel p-4"><dt className="text-[13px] text-muted">{t("pending")}</dt><dd className="text-lg font-semibold">{usage.pending_invitations}</dd></div>
            <div className="glass-soft rounded-panel p-4"><dt className="text-[13px] text-muted">{t("sites")}</dt><dd className="text-lg font-semibold">{billing?.sites_published ?? 0}</dd></div>
            <div className="glass-soft rounded-panel p-4"><dt className="text-[13px] text-muted">{t("bookings")}</dt><dd className="text-lg font-semibold">{billing?.bookings_30d ?? 0}</dd></div>
          </dl>
          <p className="text-[13px] text-muted">
            {t("lastActivity")}: {billing?.last_activity
              ? format.dateTime(new Date(billing.last_activity), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
              : t("noActivity")}
          </p>
        </section>
      ) : null}

      {billing ? (
        <section aria-labelledby="payments" className="flex flex-col gap-4">
          <h2 id="payments" className="text-lg font-semibold">{tp("title")}</h2>
          <dl className="grid max-w-3xl grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="glass-soft rounded-panel p-4">
              <dt className="text-[13px] text-muted">{tp("state")}</dt>
              <dd><span className={`rounded-full px-2.5 py-1 text-[13px] ${paymentTone[billing.payment_state]}`}>{tstate(billing.payment_state)}</span></dd>
            </div>
            <div className="glass-soft rounded-panel p-4"><dt className="text-[13px] text-muted">{tp("paidUntil")}</dt><dd className="text-lg font-semibold">{billing.period_end ? day(billing.period_end) : "—"}</dd></div>
            <div className="glass-soft rounded-panel p-4"><dt className="text-[13px] text-muted">{tp("lastPayment")}</dt><dd className="text-lg font-semibold">{billing.last_payment_on ? day(billing.last_payment_on) : tp("none")}</dd></div>
          </dl>
          {billing.plan_name && billing.price_minor ? (
            <p className="text-[15px] text-muted">{tp("price", { plan: billing.plan_name, price: money(billing.price_minor, billing.currency ?? "ARS") })}</p>
          ) : null}

          <div className="flex flex-col gap-3">
            <h3 className="font-semibold">{tp("record")}</h3>
            <p className="max-w-xl text-[15px] text-muted">{tp("recordHint")}</p>
            <RecordPaymentForm organizationId={org.id} defaultAmount={minorToInput(billing.price_minor)} today={todayInArgentina(new Date())} />
          </div>

          <div className="flex flex-col gap-3">
            <h3 className="font-semibold">{tp("history")}</h3>
            {!history.length ? (
              <p className="text-[15px] text-muted">{tp("historyEmpty")}</p>
            ) : (
              <ul className="flex max-w-xl flex-col divide-y divide-line glass rounded-panel">
                {history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                    <div className="flex flex-col gap-0.5">
                      <span className={h.reversed_on ? "font-medium text-muted line-through" : "font-medium"}>{money(Number(h.amount_minor), h.currency.trim())}</span>
                      <span className="text-[13px] text-muted">{tp(`methods.${h.method as "transfer" | "cash" | "mercadopago" | "other"}`)}</span>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <time dateTime={h.paid_at} className="text-[13px] text-muted">{day(h.paid_at)}</time>
                      {h.reversed_on ? (
                        <span className="rounded-full bg-danger/10 px-2.5 py-0.5 text-[13px] text-danger">{tp("reversed", { date: day(h.reversed_on) })}</span>
                      ) : (
                        <details className="text-right">
                          <summary className="cursor-pointer text-[13px] underline">{tp("reverse")}</summary>
                          <form action={reversePayment} className="mt-2 flex max-w-xs flex-col items-end gap-2">
                            <input type="hidden" name="organizationId" value={org.id} />
                            <input type="hidden" name="paymentId" value={h.id} />
                            <p className="text-[13px] text-muted">{tp("reverseHint")}</p>
                            <Button type="submit" variant="secondary">{tp("reverseConfirm")}</Button>
                          </form>
                        </details>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="notes" className="flex flex-col gap-3">
        <h2 id="notes" className="text-lg font-semibold">{tn("title")}</h2>
        <p className="max-w-xl text-[15px] text-muted">{tn("hint")}</p>
        <OrganizationNotesForm organizationId={org.id} notes={noteRow?.notes ?? ""} />
      </section>

      <section aria-labelledby="plan" className="flex flex-col gap-3">
        <h2 id="plan" className="text-lg font-semibold">{t("subscription")}</h2>
        <form action={changePlan} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="organizationId" value={org.id} />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="planId" className="text-sm font-medium">{t("plan")}</label>
            <select id="planId" name="planId" defaultValue={sub?.plan_id} className="min-h-11 glass-input rounded-control px-3 text-[15px]">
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
          <li key={p.id} className="flex flex-col gap-4 glass rounded-panel p-5">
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
        <p className="glass-soft rounded-panel p-6 font-medium">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line glass rounded-panel">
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
