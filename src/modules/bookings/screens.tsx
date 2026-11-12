import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { buttonClass } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { getMemberContext, type MemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { addDays, formatDay, formatMoney, parseRange, todayIn } from "@/modules/accommodations";
import { PaymentsSection } from "@/modules/payments";
import { BookingForm, CancelForm, CheckInButton, CheckOutButton } from "./forms";
import { VIEWS, VIEW_STATUS, isoDate, stayQuerySchema, type BookingStatus, type View } from "./schemas";

type Property = { id: string; name: string; currency: string; timezone: string };

const STATUS_TONE: Record<BookingStatus, string> = {
  pending_payment: "bg-accent/15 text-accent",
  confirmed: "bg-accent/10 text-accent",
  checked_in: "bg-success-tint text-success",
  checked_out: "bg-white/60 text-muted",
  cancelled: "bg-danger-tint text-danger",
};

async function requirePermission(permission: "bookings.view" | "bookings.create"): Promise<MemberContext> {
  const context = await getMemberContext();
  if (!context?.permissions.has(permission)) notFound();
  return context;
}

async function loadProperties(): Promise<Property[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("properties")
    .select("id, name, currency, timezone")
    .is("archived_at", null)
    .eq("status", "active")
    .order("name");
  return (data ?? []) as Property[];
}

async function PropertyPicker({ properties, current, path, extra = "" }: { properties: Property[]; current: Property; path: string; extra?: string }) {
  if (properties.length < 2) return null;
  const t = await getTranslations("bookings");
  return (
    <nav aria-label={t("propertyPicker")} className="flex flex-wrap gap-2">
      {properties.map((p) => (
        <Link
          key={p.id}
          href={`${path}?propiedad=${p.id}${extra}`}
          aria-current={p.id === current.id ? "true" : undefined}
          className={`flex min-h-11 items-center rounded-full px-4 text-[14px] ${p.id === current.id ? "cta text-accent-contrast" : "glass-soft hover:bg-white/70"}`}
        >
          {p.name}
        </Link>
      ))}
    </nav>
  );
}

function StatusBadge({ status, label }: { status: BookingStatus; label: string }) {
  return <span className={`rounded-full px-2.5 py-1 text-[13px] ${STATUS_TONE[status]}`}>{label}</span>;
}

function nightsBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

const selectClass = "min-h-11 glass-input rounded-control px-3 text-[15px]";

// -------------------------------------------------------------- list screen

type Row = {
  id: string; code: string; status: BookingStatus; check_in: string; check_out: string; guests_count: number;
  total_minor: number; currency: string; unit_types: { name: string } | null; units: { name: string } | null;
  guests: { full_name: string } | null;
};

export async function BookingsScreen({ searchParams }: { searchParams: Promise<{ propiedad?: string; vista?: string }> }) {
  const context = await requirePermission("bookings.view");
  await connection(); // "today" depends on the clock
  const t = await getTranslations("bookings");
  const search = await searchParams;
  const properties = await loadProperties();
  const property = properties.find((p) => p.id === search.propiedad) ?? properties[0];
  const view: View = VIEWS.find((v) => v === search.vista) ?? "upcoming";
  const canCreate = context.permissions.has("bookings.create");

  if (!property) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <div className="glass-soft rounded-panel p-6"><p className="font-medium">{t("noProperties")}</p></div>
      </div>
    );
  }

  const today = todayIn(property.timezone);
  const supabase = await createClient();
  const select = "id, code, status, check_in, check_out, guests_count, total_minor, currency, unit_types(name), units(name), guests(full_name)";
  const status = VIEW_STATUS[view];
  const base = supabase.from("bookings").select(select).eq("property_id", property.id).eq("status", status);
  const [{ data }, { data: arrivals }, { data: departures }, { data: pendingCount }] = await Promise.all([
    (status === "confirmed" || status === "pending_payment" ? base.order("check_in") : status === "checked_in" ? base.order("check_out") : base.order("check_in", { ascending: false })).limit(100),
    supabase.from("bookings").select("id", { count: "exact", head: true }).eq("property_id", property.id).eq("status", "confirmed").eq("check_in", today).then((r) => ({ data: r.count ?? 0 })),
    supabase.from("bookings").select("id", { count: "exact", head: true }).eq("property_id", property.id).eq("status", "checked_in").eq("check_out", today).then((r) => ({ data: r.count ?? 0 })),
    supabase.from("bookings").select("id", { count: "exact", head: true }).eq("property_id", property.id).eq("status", "pending_payment").then((r) => ({ data: r.count ?? 0 })),
  ]);
  const rows = (data ?? []) as unknown as Row[];
  const tabHref = (v: View) => `/reservas?propiedad=${property.id}&vista=${v}`;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-[15px] text-muted">{t("intro")}</p>
        </div>
        {canCreate ? <Link href={`/reservas/nueva?propiedad=${property.id}`} className={buttonClass("primary")}>{t("new")}</Link> : null}
      </header>
      <PropertyPicker properties={properties} current={property} path="/reservas" extra={`&vista=${view}`} />

      <dl className="grid grid-cols-2 gap-3 sm:max-w-md">
        <div className="glass-soft flex flex-col rounded-panel px-4 py-3"><dt className="text-[13px] text-muted">{t("arrivalsToday")}</dt><dd className="text-2xl font-semibold">{arrivals as unknown as number}</dd></div>
        <div className="glass-soft flex flex-col rounded-panel px-4 py-3"><dt className="text-[13px] text-muted">{t("departuresToday")}</dt><dd className="text-2xl font-semibold">{departures as unknown as number}</dd></div>
      </dl>

      <nav aria-label={t("views")} className="flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <Link key={v} href={tabHref(v)} aria-current={v === view ? "true" : undefined} className={`flex min-h-11 items-center rounded-full px-4 text-[14px] ${v === view ? "cta text-accent-contrast" : "glass-soft hover:bg-white/70"}`}>
            {t(`views_${v}`)}{v === "pending" && (pendingCount as unknown as number) > 0 ? ` (${pendingCount as unknown as number})` : ""}
          </Link>
        ))}
      </nav>

      {!rows.length ? (
        <div className="glass-soft flex flex-col gap-1 rounded-panel p-6">
          <p className="font-medium">{t(`empty_${view}`)}</p>
          {view === "upcoming" && canCreate ? <p className="text-[15px] text-muted">{t("emptyAction")}</p> : null}
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((b) => (
            <li key={b.id}>
              <Link href={`/reservas/${b.id}`} className="glass flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-panel p-4 transition-transform duration-200 hover:-translate-y-0.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[16px] font-semibold">{b.guests?.full_name ?? t("guestUnknown")}</span>
                  <span className="truncate text-[14px] text-muted">{b.unit_types?.name} · {b.units?.name}</span>
                </div>
                <div className="flex flex-col gap-0.5 text-[14px]">
                  <span>{formatDay(b.check_in)} → {formatDay(b.check_out)}</span>
                  <span className="text-muted">{t("nights", { count: nightsBetween(b.check_in, b.check_out) })} · {t("guestsCount", { count: b.guests_count })}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold">{formatMoney(b.total_minor, b.currency)}</span>
                  <StatusBadge status={b.status} label={t(`status.${b.status}`)} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------- new booking screen

type Search = Promise<{ propiedad?: string; tipo?: string; entrada?: string; salida?: string; huespedes?: string }>;
type Quote = { total_minor: number; currency: string; min_nights: number; free_units: number; max_guests: number; nights: { date: string; price_minor: number }[] };

export async function NewBookingScreen({ searchParams }: { searchParams: Search }) {
  await requirePermission("bookings.create");
  await connection();
  const t = await getTranslations("bookings");
  const te = await getTranslations("bookings.errors");
  const search = await searchParams;
  const properties = await loadProperties();
  const property = properties.find((p) => p.id === search.propiedad) ?? properties[0];
  if (!property) notFound();

  const supabase = await createClient();
  const { data: typeRows } = await supabase
    .from("unit_types")
    .select("id, name, kind, max_guests")
    .eq("property_id", property.id)
    .eq("status", "active")
    .is("archived_at", null)
    .order("sort_order")
    .order("name");
  const types = (typeRows ?? []) as { id: string; name: string; kind: "individual" | "pooled"; max_guests: number }[];
  const today = todayIn(property.timezone);
  const picked = types.find((x) => x.id === search.tipo) ?? types[0];
  const from = search.entrada && isoDate.safeParse(search.entrada).success ? search.entrada : today;
  const to = search.salida && isoDate.safeParse(search.salida).success ? search.salida : addDays(from, 1);
  const guests = search.huespedes ?? "2";
  const asked = Boolean(search.tipo && search.entrada && search.salida);

  let problem: string | null = null;
  let quote: Quote | null = null;
  let freeUnits: { id: string; name: string }[] | null = null;
  const query = asked && picked ? stayQuerySchema.safeParse({ unitTypeId: picked.id, from, to, guests }) : null;
  if (query && !query.success) problem = te("rangeInvalid");
  else if (query?.success && picked) {
    if (query.data.from < today) problem = te("check_in_in_past");
    else if (query.data.guests > picked.max_guests) problem = te("too_many_guests");
    else {
      const { data, error } = await supabase.rpc("quote_stay", { p_unit_type_id: picked.id, p_check_in: from, p_check_out: to });
      if (error || !data) problem = error?.message?.includes("no_rate") ? te("no_rate") : error?.message?.includes("stay_too_long") ? te("stay_too_long") : te("quoteFailed");
      else {
        quote = data as Quote;
        if (nightsBetween(from, to) < quote.min_nights) problem = te("minNights", { count: quote.min_nights });
        if (picked.kind === "individual" && quote.free_units > 1) {
          const [{ data: unitRows }, { data: occ }] = await Promise.all([
            supabase.from("units").select("id, name").eq("unit_type_id", picked.id).eq("status", "active").is("archived_at", null).order("sort_order").order("name"),
            supabase.from("unit_occupancy").select("unit_id, stay").eq("property_id", property.id).eq("active", true).overlaps("stay", `[${from},${to})`),
          ]);
          const busy = new Set((occ ?? []).flatMap((o) => (parseRange(o.stay as string) ? [o.unit_id as string] : [])));
          freeUnits = ((unitRows ?? []) as { id: string; name: string }[]).filter((u) => !busy.has(u.id));
        }
      }
    }
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <Link href={`/reservas?propiedad=${property.id}`} className="text-sm underline">{t("back")}</Link>
        <h1 className="text-[28px] font-semibold tracking-tight">{t("new")}</h1>
        <p className="text-[15px] text-muted">{t("newIntro", { property: property.name })}</p>
      </header>
      <PropertyPicker properties={properties} current={property} path="/reservas/nueva" />

      {!types.length ? (
        <p className="glass-soft rounded-panel p-6 text-[15px]">{t("noTypes")} <Link href="/alojamientos" className="underline">{t("goToAccommodations")}</Link></p>
      ) : (
        <form method="get" action="/reservas/nueva" noValidate className="glass flex flex-col gap-4 rounded-panel p-6">
          <input type="hidden" name="propiedad" value={property.id} />
          <h2 className="text-lg font-semibold">{t("stepStay")}</h2>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="tipo" className="text-sm font-medium">{t("type")}</label>
            <select id="tipo" name="tipo" defaultValue={picked?.id} className={selectClass}>
              {types.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("checkIn")} name="entrada" type="date" required defaultValue={from} min={today} />
            <Field label={t("checkOut")} name="salida" type="date" required defaultValue={to} min={addDays(from, 1)} hint={t("checkOutHint")} />
          </div>
          <Field label={t("guestsLabel")} name="huespedes" type="number" min={1} max={50} required defaultValue={guests} />
          <div><button type="submit" className={buttonClass("secondary")}>{t("check")}</button></div>
        </form>
      )}

      {problem ? <p role="alert" className="rounded-panel bg-danger-tint p-4 text-[15px] text-danger">{problem}</p> : null}

      {quote && picked && !problem ? (
        quote.free_units === 0 ? (
          <p role="status" className="rounded-panel bg-danger-tint p-4 text-[15px] text-danger">{te("no_availability")}</p>
        ) : (
          <section aria-labelledby="quote-title" className="glass flex flex-col gap-5 rounded-panel p-6">
            <div className="flex flex-col gap-1">
              <h2 id="quote-title" className="text-lg font-semibold">{t("stepGuest")}</h2>
              <p className="text-[15px] text-muted">
                {picked.name} · {formatDay(from)} → {formatDay(to)} · {t("nights", { count: nightsBetween(from, to) })} · {t("freeUnits", { count: quote.free_units })}
              </p>
            </div>
            <div className="glass-soft flex items-baseline justify-between gap-3 rounded-control px-4 py-3">
              <span className="text-[15px]">{t("totalLabel")}</span>
              <span className="text-2xl font-semibold" data-testid="quote-total">{formatMoney(quote.total_minor, quote.currency)}</span>
            </div>
            <BookingForm stay={{ unitTypeId: picked.id, from, to, guests: Number(guests) }} freeUnits={freeUnits} maxGuests={picked.max_guests} />
          </section>
        )
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ detail screen

type Detail = Row & {
  property_id: string; price_adjusted: boolean; notes: string | null; cancel_reason: string | null; cancelled_at: string | null;
  checked_in_at: string | null; checked_out_at: string | null; created_at: string;
  hold_expires_at: string | null; pay_method: string | null;
  guests: { full_name: string; phone: string; email: string | null } | null;
};

export async function BookingScreen({ params }: { params: Promise<{ id: string }> }) {
  const context = await requirePermission("bookings.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const t = await getTranslations("bookings");
  const supabase = await createClient();
  const [{ data }, { data: nightRows }] = await Promise.all([
    supabase
      .from("bookings")
      .select("id, code, status, check_in, check_out, guests_count, total_minor, currency, price_adjusted, notes, cancel_reason, cancelled_at, checked_in_at, checked_out_at, created_at, property_id, hold_expires_at, pay_method, unit_types(name), units(name), guests(full_name, phone, email)")
      .eq("id", id)
      .maybeSingle(),
    supabase.from("booking_nights").select("night, price_minor").eq("booking_id", id).order("night"),
  ]);
  if (!data) notFound();
  const b = data as unknown as Detail;
  const nights = (nightRows ?? []) as { night: string; price_minor: number }[];
  const { data: propertyRow } = await supabase.from("properties").select("deposit_percent").eq("id", b.property_id).maybeSingle();
  const depositPercent = Number((propertyRow as { deposit_percent: number } | null)?.deposit_percent ?? 30);
  const canCheck = context.permissions.has("checkin.manage");
  const canCancel = context.permissions.has("bookings.cancel");
  const stamp = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <Link href={`/reservas?propiedad=${b.property_id}`} className="text-sm underline">{t("back")}</Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-[28px] font-semibold tracking-tight">{b.guests?.full_name ?? t("guestUnknown")}</h1>
          <StatusBadge status={b.status} label={t(`status.${b.status}`)} />
        </div>
        <p className="text-[15px] text-muted">{t("detail.code")}: <span className="font-mono text-foreground" data-testid="booking-code">{b.code}</span></p>
      </header>

      <section aria-labelledby="stay-title" className="glass flex flex-col gap-4 rounded-panel p-6">
        <h2 id="stay-title" className="text-lg font-semibold">{t("detail.stay")}</h2>
        <dl className="grid gap-x-6 gap-y-3 text-[15px] sm:grid-cols-2">
          <div><dt className="text-[13px] text-muted">{t("detail.accommodation")}</dt><dd>{b.unit_types?.name} · {b.units?.name}</dd></div>
          <div><dt className="text-[13px] text-muted">{t("detail.dates")}</dt><dd>{formatDay(b.check_in, { day: "numeric", month: "long", year: "numeric" })} → {formatDay(b.check_out, { day: "numeric", month: "long", year: "numeric" })}</dd></div>
          <div><dt className="text-[13px] text-muted">{t("detail.nights")}</dt><dd>{t("nights", { count: nightsBetween(b.check_in, b.check_out) })}</dd></div>
          <div><dt className="text-[13px] text-muted">{t("detail.guests")}</dt><dd>{t("guestsCount", { count: b.guests_count })}</dd></div>
          {b.checked_in_at ? <div><dt className="text-[13px] text-muted">{t("detail.checkedInAt")}</dt><dd>{stamp(b.checked_in_at)}</dd></div> : null}
          {b.checked_out_at ? <div><dt className="text-[13px] text-muted">{t("detail.checkedOutAt")}</dt><dd>{stamp(b.checked_out_at)}</dd></div> : null}
        </dl>
        {b.notes ? <p className="glass-soft rounded-control p-3 text-[15px]"><span className="text-[13px] text-muted">{t("detail.notes")}: </span>{b.notes}</p> : null}
      </section>

      <section aria-labelledby="guest-title" className="glass flex flex-col gap-3 rounded-panel p-6">
        <h2 id="guest-title" className="text-lg font-semibold">{t("detail.guest")}</h2>
        <dl className="grid gap-x-6 gap-y-3 text-[15px] sm:grid-cols-2">
          <div><dt className="text-[13px] text-muted">{t("detail.phone")}</dt><dd>{b.guests?.phone}</dd></div>
          <div><dt className="text-[13px] text-muted">{t("detail.email")}</dt><dd>{b.guests?.email ?? t("detail.noEmail")}</dd></div>
        </dl>
      </section>

      <section aria-labelledby="price-title" className="glass flex flex-col gap-3 rounded-panel p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="price-title" className="text-lg font-semibold">{t("detail.price")}</h2>
          <span className="text-2xl font-semibold" data-testid="booking-total">{formatMoney(b.total_minor, b.currency)}</span>
        </div>
        {b.price_adjusted ? <p className="text-[14px] text-muted">{t("detail.adjusted")}</p> : null}
        <ul className="flex flex-col gap-1 text-[14px]">
          {nights.map((n) => (
            <li key={n.night} className="flex justify-between gap-3"><span className="capitalize">{formatDay(n.night, { weekday: "short", day: "numeric", month: "short" })}</span><span>{formatMoney(n.price_minor, b.currency)}</span></li>
          ))}
        </ul>
      </section>

      <PaymentsSection
        bookingId={b.id}
        status={b.status}
        totalMinor={b.total_minor}
        currency={b.currency}
        depositPercent={depositPercent}
        canRecord={context.permissions.has("payments.record")}
        canRefund={context.permissions.has("payments.refund")}
        payMethod={b.pay_method}
        holdExpiresAt={b.hold_expires_at}
      />

      {b.status === "cancelled" ? (
        <section className="glass-soft flex flex-col gap-1 rounded-panel p-6">
          <h2 className="text-lg font-semibold">{t("detail.cancelled")}</h2>
          <p className="text-[15px] text-muted">{stamp(b.cancelled_at)}{b.cancel_reason ? ` · ${b.cancel_reason}` : ""}</p>
          <p className="text-[14px] text-muted">{t("detail.datesFreed")}</p>
        </section>
      ) : null}

      {canCheck && b.status === "confirmed" ? <section className="glass flex flex-col gap-3 rounded-panel p-6"><h2 className="text-lg font-semibold">{t("detail.arrival")}</h2><p className="text-[14px] text-muted">{t("detail.checkInHint")}</p><CheckInButton id={b.id} /></section> : null}
      {canCheck && b.status === "checked_in" ? <section className="glass flex flex-col gap-3 rounded-panel p-6"><h2 className="text-lg font-semibold">{t("detail.departure")}</h2><p className="text-[14px] text-muted">{t("detail.checkOutHint")}</p><CheckOutButton id={b.id} /></section> : null}
      {canCancel && (b.status === "confirmed" || b.status === "pending_payment") ? (
        <section className="glass flex flex-col gap-3 rounded-panel p-6">
          <h2 className="text-lg font-semibold">{t("cancel.title")}</h2>
          <p className="text-[14px] text-muted">{t("cancel.hint")}</p>
          <CancelForm id={b.id} />
        </section>
      ) : null}
    </div>
  );
}
