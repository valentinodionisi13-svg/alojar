import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { buttonClass } from "@/components/ui/button";
import { getMemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { addDays, formatDay, parseRange, todayIn } from "@/modules/accommodations";

type StepKey = "property" | "accommodations" | "photos" | "prices" | "payments" | "publish";
type Step = { key: StepKey; href: string; done: boolean };

/** Whether any photo was uploaded to any site of the organization. */
function hasPhotos(contents: unknown[]): boolean {
  return contents.some((content) => {
    const media = (content as { media?: { logo?: unknown; cover?: unknown; gallery?: unknown[]; units?: Record<string, unknown[]> } } | null)?.media;
    if (!media) return false;
    return Boolean(media.logo || media.cover || media.gallery?.length || Object.values(media.units ?? {}).some((list) => list.length));
  });
}

function Ring({ done, total }: { done: number; total: number }) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg viewBox="0 0 80 80" className="size-20 shrink-0 -rotate-90" aria-hidden="true">
      <circle cx="40" cy="40" r={radius} fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="7" />
      <circle
        cx="40" cy="40" r={radius} fill="none" stroke="var(--cta-mid)" strokeWidth="7" strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - done / total)}
      />
    </svg>
  );
}

function Check({ done }: { done: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-7 shrink-0 place-items-center rounded-full border text-sm ${
        done ? "border-transparent bg-success text-background" : "border-line text-transparent"
      }`}
    >
      ✓
    </span>
  );
}

export async function HomeScreen() {
  await connection(); // "today" depends on the clock
  const context = await getMemberContext();
  if (!context) notFound();
  const t = await getTranslations("home");
  const supabase = await createClient();
  const can = (key: Parameters<typeof context.permissions.has>[0]) => context.permissions.has(key);

  const { data: organization } = await supabase.from("organizations").select("name").maybeSingle();
  const { data: properties } = can("properties.view")
    ? await supabase.from("properties").select("id, timezone").is("archived_at", null).order("created_at")
    : { data: null };

  // ---- First steps (only for people who set the business up) ----
  let steps: Step[] = [];
  if (can("properties.manage")) {
    const [types, rates, sites, settings, account] = await Promise.all([
      supabase.from("unit_types").select("id", { count: "exact", head: true }).is("archived_at", null),
      supabase.from("rates").select("id", { count: "exact", head: true }),
      supabase.from("property_sites").select("published, content"),
      supabase.from("payment_settings").select("accept_transfer, accept_mercadopago").maybeSingle(),
      supabase.from("payment_accounts").select("id", { count: "exact", head: true }),
    ]);
    const siteRows = sites.data ?? [];
    steps = [
      { key: "property", href: "/propiedades/nueva", done: (properties?.length ?? 0) > 0 },
      { key: "accommodations", href: "/alojamientos/nuevo", done: (types.count ?? 0) > 0 },
      { key: "photos", href: "/sitio", done: hasPhotos(siteRows.map((s) => s.content)) },
      { key: "prices", href: "/alojamientos", done: (rates.count ?? 0) > 0 },
      {
        key: "payments",
        href: "/ajustes/cobros",
        done: Boolean(settings.data?.accept_transfer) || (account.count ?? 0) > 0,
      },
      { key: "publish", href: "/sitio", done: siteRows.some((s) => s.published) },
    ];
  }
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);

  // ---- Today, the week ahead and what needs attention ----
  type Row = {
    id: string; code: string; status: string; check_in: string; check_out: string; hold_expires_at: string | null;
    guests: { full_name: string } | null; unit_types: { name: string } | null; units: { name: string } | null;
  };
  type Overview = {
    day: string; timezone: string;
    tiles: { key: "arrivals" | "departures" | "staying" | "pending"; value: number }[];
    week: { day: string; occupied: number; arrivals: number; departures: number }[];
    totalUnits: number;
    arrivals: Row[]; departures: Row[]; pending: Row[];
  };
  let overview: Overview | null = null;
  if (can("bookings.view") && properties?.length) {
    const timezone = properties[0].timezone;
    const day = todayIn(timezone);
    const weekEnd = addDays(day, 7);
    const columns = "id, code, status, check_in, check_out, hold_expires_at, guests(full_name), unit_types(name), units(name)";
    const count = (status: string, extra?: (q: any) => any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const q = supabase.from("bookings").select("id", { count: "exact", head: true }).eq("status", status);
      return (extra ? extra(q) : q) as PromiseLike<{ count: number | null }>;
    };
    const [arrivalsToday, departuresToday, staying, pendingCount, unitsTotal, occupancy, upcoming, pending] = await Promise.all([
      count("confirmed", (q) => q.eq("check_in", day)),
      count("checked_in", (q) => q.eq("check_out", day)),
      count("checked_in"),
      count("pending_payment"),
      supabase.from("units").select("id", { count: "exact", head: true }).eq("status", "active").is("archived_at", null),
      supabase.from("unit_occupancy").select("unit_id, stay").eq("active", true).eq("kind", "booking").overlaps("stay", `[${day},${weekEnd})`),
      supabase.from("bookings").select(columns).in("status", ["confirmed", "checked_in", "pending_payment"])
        .or(`and(check_in.gte.${day},check_in.lt.${weekEnd}),and(check_out.gte.${day},check_out.lt.${weekEnd})`)
        .order("check_in").limit(80),
      supabase.from("bookings").select(columns).eq("status", "pending_payment").order("hold_expires_at").limit(5),
    ]);
    const rows = (upcoming.data ?? []) as unknown as Row[];
    const spans = (occupancy.data ?? []).flatMap((o) => {
      const span = parseRange(o.stay as string);
      return span ? [{ unitId: o.unit_id as string, span }] : [];
    });
    const week = Array.from({ length: 7 }, (_, i) => {
      const d = addDays(day, i);
      return {
        day: d,
        occupied: new Set(spans.filter((x) => x.span.from <= d && d < x.span.to).map((x) => x.unitId)).size,
        arrivals: rows.filter((r) => r.check_in === d && r.status !== "checked_in").length,
        departures: rows.filter((r) => r.check_out === d && r.status !== "pending_payment").length,
      };
    });
    overview = {
      day, timezone,
      tiles: [
        { key: "arrivals", value: arrivalsToday.count ?? 0 },
        { key: "departures", value: departuresToday.count ?? 0 },
        { key: "staying", value: staying.count ?? 0 },
        { key: "pending", value: pendingCount.count ?? 0 },
      ],
      week,
      totalUnits: unitsTotal.count ?? 0,
      arrivals: rows.filter((r) => r.check_in >= day && r.check_in < weekEnd && r.status !== "checked_in").slice(0, 6),
      departures: rows.filter((r) => r.check_out >= day && r.check_out < weekEnd && r.status !== "pending_payment").slice(0, 6),
      pending: (pending.data ?? []) as unknown as Row[],
    };
  }
  const holdFormat = overview
    ? new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: overview.timezone })
    : null;

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[28px] font-semibold tracking-tight">{organization?.name ?? t("welcome")}</h1>
        <p className="text-[15px] text-muted">{t("subtitle")}</p>
      </header>

      {steps.length > 0 && next ? (
        <section aria-labelledby="first-steps" className="glass flex flex-col gap-6 rounded-[28px] p-6 md:p-8">
          <div className="flex items-center gap-5">
            <div className="relative grid place-items-center text-foreground">
              <Ring done={doneCount} total={steps.length} />
              <span className="absolute rotate-0 text-lg font-semibold">{doneCount}/{steps.length}</span>
            </div>
            <div className="flex flex-col gap-1">
              <h2 id="first-steps" className="text-xl font-semibold tracking-tight">{t("steps.title")}</h2>
              <p className="text-[15px] text-muted">{t("steps.intro")}</p>
            </div>
          </div>
          <ol className="flex flex-col gap-2">
            {steps.map((step) => {
              const isNext = step.key === next.key;
              return (
                <li
                  key={step.key}
                  className={`flex flex-wrap items-center gap-3 rounded-2xl px-4 py-3 ${isNext ? "glass-soft" : ""}`}
                >
                  <Check done={step.done} />
                  <div className="flex min-w-0 flex-1 basis-48 flex-col">
                    <span className={`text-[16px] ${step.done ? "text-muted line-through" : "font-semibold"}`}>
                      {t(`steps.${step.key}.title`)}
                    </span>
                    {!step.done ? <span className="text-[14px] text-muted">{t(`steps.${step.key}.hint`)}</span> : null}
                  </div>
                  {isNext ? (
                    <Link href={step.href} className={buttonClass("primary")}>{t(`steps.${step.key}.action`)}</Link>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}

      {overview ? (
        <>
          <section aria-labelledby="today" className="flex flex-col gap-3">
            <h2 id="today" className="text-xl font-semibold tracking-tight">{t("today.title")}</h2>
            <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {overview.tiles.map((tile) => (
                <li key={tile.key} className="glass flex flex-col gap-1 rounded-[22px] p-5">
                  <span className="text-[34px] font-semibold leading-none tracking-tight">{tile.value}</span>
                  <span className="text-[14px] text-muted">{t(`today.${tile.key}`)}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="week" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="week" className="text-xl font-semibold tracking-tight">{t("week.title")}</h2>
              <Link href="/calendario" className={buttonClass("secondary")}>{t("week.open")}</Link>
            </div>
            <ul className="grid grid-cols-4 gap-2 md:grid-cols-7">
              {overview.week.map((d) => {
                const isToday = d.day === overview.day;
                const share = overview.totalUnits ? Math.min(100, Math.round((d.occupied / overview.totalUnits) * 100)) : 0;
                return (
                  <li key={d.day} className={`flex flex-col gap-2 rounded-[20px] p-3 ${isToday ? "glass ring-2 ring-accent" : "glass-soft"}`}>
                    <span className="flex flex-col leading-tight">
                      <span className="text-[12px] capitalize text-muted">{isToday ? t("week.today") : formatDay(d.day, { weekday: "short" })}</span>
                      <span className="text-xl font-semibold">{formatDay(d.day, { day: "numeric" })}</span>
                    </span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-line" role="img" aria-label={t("week.occupancy", { occupied: d.occupied, total: overview.totalUnits })}>
                      <span className="block h-full rounded-full bg-accent" style={{ width: `${share}%` }} />
                    </span>
                    <span className="text-[12px] text-muted">{t("week.occupancy", { occupied: d.occupied, total: overview.totalUnits })}</span>
                    <span className="flex gap-2 text-[12px] text-foreground-soft">
                      <span title={t("week.arrivals")}>↓ {d.arrivals}</span>
                      <span title={t("week.departures")}>↑ {d.departures}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="text-[13px] text-muted">{t("week.legend")}</p>
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            {([["arrivals", overview.arrivals, "check_in"], ["departures", overview.departures, "check_out"]] as const).map(([key, list, field]) => (
              <section key={key} aria-labelledby={`up-${key}`} className="glass flex flex-col gap-3 rounded-[28px] p-5 md:p-6">
                <h2 id={`up-${key}`} className="text-lg font-semibold tracking-tight">{t(`upcoming.${key}`)}</h2>
                {list.length === 0 ? (
                  <p className="text-[15px] text-muted">{t(`upcoming.${key}Empty`)}</p>
                ) : (
                  <ul className="flex flex-col">
                    {list.map((r) => (
                      <li key={`${key}-${r.id}`}>
                        <Link href={`/reservas/${r.id}`} className="flex items-center justify-between gap-3 rounded-2xl px-2 py-2.5 hover:bg-glass-hover">
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate font-medium">{r.guests?.full_name ?? r.code}</span>
                            <span className="truncate text-[13px] text-muted">{[r.unit_types?.name, r.units?.name].filter(Boolean).join(" · ")}</span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end">
                            <span className="text-[14px] font-medium capitalize">{r[field] === overview.day ? t("week.today") : formatDay(r[field], { weekday: "short", day: "numeric", month: "short" })}</span>
                            {r.status === "pending_payment" ? <span className="rounded-full bg-warning-tint px-2 py-0.5 text-[12px] text-warning">{t("upcoming.unpaid")}</span> : null}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>

          {overview.pending.length > 0 ? (
            <section aria-labelledby="attention" className="glass flex flex-col gap-3 rounded-[28px] p-5 md:p-6">
              <div className="flex flex-col gap-1">
                <h2 id="attention" className="text-lg font-semibold tracking-tight">{t("attention.title")}</h2>
                <p className="text-[14px] text-muted">{t("attention.hint")}</p>
              </div>
              <ul className="flex flex-col">
                {overview.pending.map((r) => (
                  <li key={r.id}>
                    <Link href={`/reservas/${r.id}`} className="flex items-center justify-between gap-3 rounded-2xl px-2 py-2.5 hover:bg-glass-hover">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">{r.guests?.full_name ?? r.code}</span>
                        <span className="truncate text-[13px] text-muted">
                          {[r.unit_types?.name, `${formatDay(r.check_in)} – ${formatDay(r.check_out)}`].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {r.hold_expires_at && holdFormat ? (
                        <span className="shrink-0 text-[13px] text-warning">{t("attention.expires", { when: holdFormat.format(new Date(r.hold_expires_at)) })}</span>
                      ) : null}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
