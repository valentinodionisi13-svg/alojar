import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { buttonClass } from "@/components/ui/button";
import { getMemberContext, type MemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { deleteSeason, releaseBlock, setUnitArchived } from "./actions";
import { columnsInRange, freePerDay, monthDays, monthStart, mondayOf, parseRange, shiftMonth, weekDays } from "./calendar";
import { formatDay, formatMoney, minorToInput, todayIn } from "./format";
import { AddUnitForm, BaseRateForm, BlockForm, EditUnitTypeForm, NewUnitTypeForm, QuotaForm, SeasonForm, type BlockTarget } from "./forms";
import { addDays } from "./schemas";

type Search = Promise<{ propiedad?: string; semana?: string; mes?: string; vista?: string }>;
type Property = { id: string; name: string; currency: string; timezone: string };
type UnitType = {
  id: string; property_id: string; name: string; description: string | null; kind: "individual" | "pooled";
  max_guests: number; bedrooms: number; amenities: string[]; status: "active" | "inactive"; sort_order: number;
};
type Unit = { id: string; unit_type_id: string; name: string; sort_order: number; status: string };
type Rate = { id: string; unit_type_id: string; name: string; period: string | null; price_minor: number; min_nights: number; currency: string };

async function requireViewer(): Promise<MemberContext> {
  const context = await getMemberContext();
  if (!context?.permissions.has("properties.view")) notFound();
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

function pickProperty(properties: Property[], requested?: string): Property | undefined {
  return properties.find((p) => p.id === requested) ?? properties[0];
}

async function PropertyPicker({ properties, current, path, extra = "" }: { properties: Property[]; current: Property; path: string; extra?: string }) {
  if (properties.length < 2) return null;
  const t = await getTranslations("accommodations");
  return (
    <nav aria-label={t("propertyPicker")} className="flex flex-wrap gap-2">
      {properties.map((p) => (
        <Link
          key={p.id}
          href={`${path}?propiedad=${p.id}${extra}`}
          aria-current={p.id === current.id ? "true" : undefined}
          className={`flex min-h-11 items-center rounded-full px-4 text-[14px] ${p.id === current.id ? "cta" : "glass-soft hover:bg-glass-hover"}`}
        >
          {p.name}
        </Link>
      ))}
    </nav>
  );
}

async function NoProperties({ canManage }: { canManage: boolean }) {
  const t = await getTranslations("accommodations");
  return (
    <div className="glass-soft flex flex-col gap-1 rounded-panel p-6">
      <p className="font-medium">{t("noProperties")}</p>
      {canManage ? <Link href="/propiedades/nueva" className="text-sm underline">{t("createProperty")}</Link> : null}
    </div>
  );
}

// ------------------------------------------------------------- list screen

export async function AccommodationsScreen({ searchParams }: { searchParams: Search }) {
  const context = await requireViewer();
  const t = await getTranslations("accommodations");
  const properties = await loadProperties();
  const property = pickProperty(properties, (await searchParams).propiedad);
  const canManage = context.permissions.has("units.manage");

  if (!property) return <div className="flex flex-col gap-6"><h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1><NoProperties canManage={context.permissions.has("properties.manage")} /></div>;

  const supabase = await createClient();
  const [{ data: types }, { data: units }, { data: rates }] = await Promise.all([
    supabase.from("unit_types").select("id, name, kind, max_guests, bedrooms, status, amenities").eq("property_id", property.id).is("archived_at", null).order("sort_order").order("name"),
    supabase.from("units").select("id, unit_type_id").eq("property_id", property.id).is("archived_at", null),
    supabase.from("rates").select("unit_type_id, price_minor, currency").eq("property_id", property.id).is("period", null),
  ]);
  const unitCount = new Map<string, number>();
  for (const u of units ?? []) unitCount.set(u.unit_type_id, (unitCount.get(u.unit_type_id) ?? 0) + 1);
  const basePrice = new Map<string, Pick<Rate, "price_minor" | "currency">>();
  for (const r of rates ?? []) basePrice.set(r.unit_type_id, r);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
          <p className="text-[15px] text-muted">{t("intro")}</p>
        </div>
        {canManage ? <Link href={`/alojamientos/nuevo?propiedad=${property.id}`} className={buttonClass("primary")}>{t("new")}</Link> : null}
      </header>
      <PropertyPicker properties={properties} current={property} path="/alojamientos" />

      {!types?.length ? (
        <div className="glass-soft flex flex-col gap-1 rounded-panel p-6">
          <p className="font-medium">{t("empty")}</p>
          {canManage ? <p className="text-[15px] text-muted">{t("emptyAction")}</p> : null}
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {types.map((type) => {
            const price = basePrice.get(type.id);
            const count = unitCount.get(type.id) ?? 0;
            return (
              <li key={type.id}>
                <Link href={`/alojamientos/${type.id}`} className="glass flex h-full flex-col gap-3 rounded-panel p-5 transition-transform duration-200 hover:-translate-y-0.5">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-lg font-semibold">{type.name}</h2>
                    <span className={`rounded-full px-2.5 py-1 text-[13px] ${type.status === "active" ? "bg-success-tint text-success" : "bg-glass-soft text-muted"}`}>
                      {t(`status.${type.status as "active" | "inactive"}`)}
                    </span>
                  </div>
                  <p className="text-[14px] text-muted">
                    {t(`kinds.${type.kind as "individual" | "pooled"}`)} · {t("guests", { count: type.max_guests })} · {t(type.kind === "pooled" ? "slots" : "unitCount", { count })}
                  </p>
                  <p className="mt-auto text-[15px]">
                    {price ? <><span className="font-semibold">{formatMoney(price.price_minor, price.currency)}</span> <span className="text-muted">{t("perNight")}</span></> : <span className="text-muted">{t("noPrice")}</span>}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export async function NewUnitTypeScreen({ searchParams }: { searchParams: Search }) {
  const context = await getMemberContext();
  if (!context?.permissions.has("units.manage")) notFound();
  const t = await getTranslations("accommodations");
  const properties = await loadProperties();
  const property = pickProperty(properties, (await searchParams).propiedad);
  if (!property) notFound();
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("form.title")}</h1>
        <p className="text-[15px] text-muted">{t("form.forProperty", { property: property.name })}</p>
      </header>
      <PropertyPicker properties={properties} current={property} path="/alojamientos/nuevo" />
      <NewUnitTypeForm key={property.id} propertyId={property.id} canSetRates={context.permissions.has("rates.manage")} />
    </div>
  );
}

// ----------------------------------------------------------- detail screen

function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="glass flex flex-col gap-4 rounded-panel p-6">
      <header className="flex flex-col gap-1">
        <h2 id={id} className="text-lg font-semibold">{title}</h2>
        {hint ? <p className="max-w-2xl text-[14px] text-muted">{hint}</p> : null}
      </header>
      {children}
    </section>
  );
}

export async function UnitTypeScreen({ params, photos, searchParams }: { params: Promise<{ id: string }>; photos?: React.ReactNode; searchParams?: Promise<{ nuevo?: string }> }) {
  const context = await requireViewer();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: row } = await supabase
    .from("unit_types")
    .select("id, property_id, name, description, kind, max_guests, bedrooms, amenities, status, sort_order")
    .eq("id", id)
    .is("archived_at", null)
    .maybeSingle();
  if (!row) notFound();
  const type = row as UnitType;
  const t = await getTranslations("accommodations");
  const isNew = (await searchParams)?.nuevo === "1";
  const [{ data: units }, { data: rates }] = await Promise.all([
    supabase.from("units").select("id, unit_type_id, name, sort_order, status").eq("unit_type_id", id).is("archived_at", null).order("sort_order").order("name"),
    supabase.from("rates").select("id, unit_type_id, name, period, price_minor, min_nights, currency").eq("unit_type_id", id).order("period", { nullsFirst: true }),
  ]);
  const unitList = (units ?? []) as Unit[];
  const rateList = (rates ?? []) as Rate[];
  const base = rateList.find((r) => r.period === null);
  const seasons = rateList.filter((r) => r.period !== null).map((r) => ({ ...r, span: parseRange(r.period!) })).sort((a, b) => (a.span?.from ?? "").localeCompare(b.span?.from ?? ""));
  const canUnits = context.permissions.has("units.manage");
  const canRates = context.permissions.has("rates.manage");
  const currency = base?.currency ?? rateList[0]?.currency ?? "ARS";

  return (
    <div className="flex flex-col gap-6">
      <Link href={`/alojamientos?propiedad=${type.property_id}`} className="text-sm underline">{t("back")}</Link>
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{type.name}</h1>
        <p className="text-[15px] text-muted">{t(`kinds.${type.kind}`)} · {t("guests", { count: type.max_guests })} · {t("bedroomsCount", { count: type.bedrooms })}</p>
      </header>

      <Section id="data" title={t("sections.data")}>
        {canUnits ? (
          <EditUnitTypeForm values={{ id: type.id, name: type.name, description: type.description ?? "", maxGuests: type.max_guests, bedrooms: type.bedrooms, amenities: type.amenities, status: type.status }} />
        ) : (
          <div className="flex flex-col gap-2 text-[15px]">
            {type.description ? <p>{type.description}</p> : null}
            {type.amenities.length ? <p className="text-muted">{type.amenities.map((a) => t(`amenities.${a as "wifi"}`)).join(" · ")}</p> : null}
          </div>
        )}
      </Section>

      {isNew ? <Alert tone="success">{t("justCreated")}</Alert> : null}

      {photos}

      <Section id="units" title={type.kind === "pooled" ? t("sections.quota") : t("sections.units")} hint={type.kind === "pooled" ? t("units.pooledHint") : t("units.individualHint")}>
        {type.kind === "pooled" ? (
          canUnits ? <QuotaForm unitTypeId={type.id} quota={unitList.length} /> : <p className="text-[15px]">{t("slots", { count: unitList.length })}</p>
        ) : (
          <>
            {unitList.length ? (
              <ul className="flex flex-col divide-y divide-white/50">
                {unitList.map((u) => (
                  <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <span className="font-medium">{u.name}</span>
                    {canUnits ? (
                      <form action={setUnitArchived}>
                        <input type="hidden" name="id" value={u.id} />
                        <button type="submit" className="min-h-11 px-2 text-sm underline">{t("units.remove")}</button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : <p className="text-[15px] text-muted">{t("units.none")}</p>}
            {canUnits ? <AddUnitForm unitTypeId={type.id} /> : null}
          </>
        )}
      </Section>

      <Section id="rates" title={t("sections.rates")} hint={t("rates.hint")}>
        <div className="flex flex-col gap-3">
          <h3 className="text-[15px] font-semibold">{t("rates.base")}</h3>
          {canRates ? (
            <BaseRateForm unitTypeId={type.id} price={base ? minorToInput(base.price_minor) : ""} minNights={base?.min_nights ?? 1} />
          ) : base ? (
            <p className="text-[15px]">{formatMoney(base.price_minor, currency)} <span className="text-muted">{t("perNight")} · {t("rates.minNightsValue", { count: base.min_nights })}</span></p>
          ) : <p className="text-[15px] text-muted">{t("noPrice")}</p>}
        </div>
        <div className="flex flex-col gap-3">
          <h3 className="text-[15px] font-semibold">{t("rates.seasons")}</h3>
          {seasons.length ? (
            <ul className="flex flex-col divide-y divide-white/50">
              {seasons.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div className="flex flex-col">
                    <span className="font-medium">{s.name}</span>
                    <span className="text-[13px] text-muted">
                      {s.span ? `${formatDay(s.span.from, { day: "numeric", month: "short", year: "numeric" })} – ${formatDay(addDays(s.span.to, -1), { day: "numeric", month: "short", year: "numeric" })}` : ""} · {t("rates.minNightsValue", { count: s.min_nights })}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-semibold">{formatMoney(s.price_minor, s.currency)}</span>
                    {canRates ? (
                      <form action={deleteSeason}>
                        <input type="hidden" name="id" value={s.id} />
                        <button type="submit" className="min-h-11 px-2 text-sm underline">{t("rates.deleteSeason")}</button>
                      </form>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="text-[15px] text-muted">{t("rates.noSeasons")}</p>}
          {canRates ? <SeasonForm unitTypeId={type.id} /> : null}
        </div>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------- calendar screen

type CalendarData = {
  types: Pick<UnitType, "id" | "name" | "kind">[];
  units: Unit[];
  occupancy: { id: string; unitId: string; span: { from: string; to: string }; kind: string; reason: string | null; bookingId: string | null }[];
  guestOf: Map<string, string>;
};

async function loadCalendarData(context: MemberContext, propertyId: string, first: string, rangeEnd: string): Promise<CalendarData> {
  const supabase = await createClient();
  const [{ data: typeRows }, { data: unitRows }, { data: occRows }] = await Promise.all([
    supabase.from("unit_types").select("id, name, kind, sort_order").eq("property_id", propertyId).eq("status", "active").is("archived_at", null).order("sort_order").order("name"),
    supabase.from("units").select("id, unit_type_id, name, sort_order").eq("property_id", propertyId).eq("status", "active").is("archived_at", null).order("sort_order").order("name"),
    supabase.from("unit_occupancy").select("id, unit_id, stay, kind, reason, booking_id").eq("property_id", propertyId).eq("active", true).overlaps("stay", `[${first},${rangeEnd})`),
  ]);
  const types = (typeRows ?? []) as CalendarData["types"];
  const units = (unitRows ?? []) as Unit[];
  const occupancy = (occRows ?? []).flatMap((o) => { const span = parseRange(o.stay as string); return span ? [{ id: o.id as string, unitId: o.unit_id as string, span, kind: o.kind as string, reason: (o.reason as string | null) ?? null, bookingId: (o.booking_id as string | null) ?? null }] : []; });

  // Booking bars show the guest and open the booking; people without booking access just see "reserved".
  const bookingIds = occupancy.flatMap((o) => (o.bookingId ? [o.bookingId] : []));
  const guestOf = new Map<string, string>();
  if (bookingIds.length && context.permissions.has("bookings.view")) {
    const { data: bookingRows } = await supabase.from("bookings").select("id, guests(full_name)").in("id", bookingIds);
    for (const row of (bookingRows ?? []) as unknown as { id: string; guests: { full_name: string } | null }[]) if (row.guests) guestOf.set(row.id, row.guests.full_name);
  }
  return { types, units, occupancy, guestOf };
}

/** Rows = units, columns = days. `compact` is the small version used on the home screen. */
async function CalendarGrid({ days, today, data, canBlock, month = false, compact = false }: { days: string[]; today: string; data: CalendarData; canBlock: boolean; month?: boolean; compact?: boolean }) {
  const t = await getTranslations("calendar");
  const { types, units, occupancy, guestOf } = data;
  const first = days[0]!;
  const gridStyle = { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` };
  const labelWidth = compact ? "grid-cols-[6.5rem_1fr]" : "grid-cols-[8rem_1fr] md:grid-cols-[10rem_1fr]";
  const rowH = compact ? "h-7" : "h-10";
  const barH = compact ? "h-6" : "h-8";
  const minW = month ? "min-w-[64rem]" : compact ? "min-w-[34rem]" : "min-w-[44rem]";
  const text = compact ? "text-[12px]" : "text-[13px]";
  return (
    <>
        {!types.length ? (
      <p className="glass-soft rounded-control p-4 text-[15px]">{t("noTypes")} <Link href="/alojamientos" className="underline">{t("goToAccommodations")}</Link></p>
    ) : (
      <div className="overflow-x-auto">
        <div className={`${minW} flex flex-col ${compact ? "gap-0" : "gap-1"}`}>
          <div className={`grid ${labelWidth} items-end gap-3`}>
            <span />
            <div className="grid" style={gridStyle}>
              {days.map((day) => (
                <div key={day} className={`flex flex-col items-center ${compact ? "py-0" : "py-1"} ${text} ${day === today ? "font-semibold text-accent" : "text-muted"}`}>
                  <span className="capitalize">{formatDay(day, { weekday: month ? "narrow" : "short" })}</span>
                  <span className={`grid ${compact ? "size-6" : "size-7"} place-items-center ${day === today ? "rounded-full bg-accent text-accent-contrast" : ""}`}>{formatDay(day, { day: "numeric" })}</span>
                </div>
              ))}
            </div>
          </div>

          {types.map((type) => {
            const typeUnits = units.filter((u) => u.unit_type_id === type.id);
            if (type.kind === "pooled") {
              const free = freePerDay(days, typeUnits.map((u) => u.id), occupancy.filter((o) => typeUnits.some((u) => u.id === o.unitId)));
              return (
                <div key={type.id} className={`grid ${labelWidth} items-center gap-3 ${compact ? "py-0.5" : "py-1"}`}>
                  <div className="flex flex-col"><span className="truncate font-medium">{type.name}</span><span className="text-[12px] text-muted">{t("slotsTotal", { count: typeUnits.length })}</span></div>
                  <div className="grid" style={gridStyle}>
                    {free.map((n, i) => (
                      <div key={days[i]} className="px-0.5">
                        <div className={`grid ${rowH} place-items-center rounded-full text-[14px] font-medium ${n === 0 ? "bg-danger-tint text-danger" : "glass-soft"}`} aria-label={t("freeSlots", { count: n })}>{n}</div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            }
            return typeUnits.map((u) => (
              <div key={u.id} className={`grid ${labelWidth} items-center gap-3 ${compact ? "py-0.5" : "py-1"}`}>
                <div className="flex flex-col"><span className="truncate font-medium">{u.name}</span><span className="truncate text-[12px] text-muted">{type.name}</span></div>
                <div className="relative">
                  <div className="absolute inset-0 grid" style={gridStyle} aria-hidden>
                    {days.map((day) => <div key={day} className={`mx-0.5 rounded-full ${day === today ? "bg-accent/10" : "bg-glass-soft"}`} />)}
                  </div>
                  <div className={`relative grid ${rowH} items-center`} style={gridStyle}>
                    {occupancy.filter((o) => o.unitId === u.id).map((o) => {
                      const cols = columnsInRange(first, days.length, o.span);
                      if (!cols) return null;
                      const guest = o.bookingId ? guestOf.get(o.bookingId) : undefined;
                      const label = o.reason ?? guest ?? (o.kind === "block" ? t("blocked") : t("booked"));
                      const shape = `${cols.cutBefore ? "rounded-l-md" : "rounded-l-full"} ${cols.cutAfter ? "rounded-r-md" : "rounded-r-full"}`;
                      if (o.bookingId && guest) {
                        return (
                          <Link
                            key={o.id}
                            href={`/reservas/${o.bookingId}`}
                            style={{ gridColumn: `${cols.start} / ${cols.end}` }}
                            className={`cta mx-0.5 flex ${barH} items-center overflow-hidden px-3 ${text} text-white ${shape}`}
                            title={label}
                          >
                            <span className="truncate">{label}</span>
                          </Link>
                        );
                      }
                      return (
                        <div
                          key={o.id}
                          style={{ gridColumn: `${cols.start} / ${cols.end}` }}
                          className={`cta mx-0.5 flex ${barH} items-center justify-between gap-1 overflow-hidden px-3 ${text} text-white ${shape}`}
                          title={label}
                        >
                          <span className="truncate">{label}</span>
                          {canBlock && o.kind === "block" ? (
                            <form action={releaseBlock}>
                              <input type="hidden" name="id" value={o.id} />
                              <button type="submit" aria-label={t("release", { name: u.name })} title={t("releaseTitle")} className="grid size-6 place-items-center rounded-full bg-white/20 hover:bg-white/35">×</button>
                            </form>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ));
          })}
        </div>
      </div>
    )}
    </>
  );
}


/** Compact next-7-days view for the home screen (first complex the person can see). */
export async function WeekGlance() {
  const context = await requireViewer();
  await connection(); // "today" depends on the clock
  if (!context.permissions.has("properties.view")) return null;
  const t = await getTranslations("calendar");
  const property = (await loadProperties())[0];
  if (!property) return null;
  const today = todayIn(property.timezone);
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const data = await loadCalendarData(context, property.id, today, addDays(today, 7));
  if (!data.types.length) return null;
  return (
    <section aria-labelledby="week" className="glass flex flex-col gap-3 rounded-[28px] p-4 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="week" className="text-lg font-semibold tracking-tight">{t("glance.title")}</h2>
        <Link href="/calendario" className="text-[14px] font-medium underline underline-offset-4">{t("glance.open")}</Link>
      </div>
      <div className="overflow-x-auto">
        <CalendarGrid days={days} today={today} data={data} canBlock={false} compact />
      </div>
    </section>
  );
}

export async function CalendarScreen({ searchParams }: { searchParams: Search }) {
  const context = await requireViewer();
  await connection(); // "today" depends on the clock
  const t = await getTranslations("calendar");
  const search = await searchParams;
  const properties = await loadProperties();
  const property = pickProperty(properties, search.propiedad);
  const canBlock = context.permissions.has("availability.manage");
  if (!property) return <div className="flex flex-col gap-6"><h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1><NoProperties canManage={context.permissions.has("properties.manage")} /></div>;

  const today = todayIn(property.timezone);
  const isMonth = search.vista === "mes" || (search.vista !== "semana" && !search.semana); // month by default; a week link keeps showing that week
  const validDay = (value?: string) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : null);
  const monday = mondayOf(validDay(search.semana) ?? today);
  const monthFirst = monthStart(validDay(search.mes ? `${search.mes}-01` : undefined) ?? today);
  const days = isMonth ? monthDays(monthFirst) : weekDays(monday);
  const first = days[0]!;
  const rangeEnd = addDays(days.at(-1)!, 1);

  const data = await loadCalendarData(context, property.id, first, rangeEnd);
  const { types, units } = data;
  const targets: BlockTarget[] = [];
  for (const type of types) {
    if (type.kind === "pooled") targets.push({ value: `type:${type.id}`, label: `${type.name} (${t("block.byQuantity")})`, pooled: true });
    else for (const u of units.filter((x) => x.unit_type_id === type.id)) targets.push({ value: `unit:${u.id}`, label: `${type.name} · ${u.name}`, pooled: false });
  }

  const base = `/calendario?propiedad=${property.id}`;
  const weekLink = (week: string) => `${base}&vista=semana&semana=${week}`;
  const monthLink = (month: string) => `${base}&vista=mes&mes=${month.slice(0, 7)}`;
  const prev = isMonth ? monthLink(shiftMonth(monthFirst, -1)) : weekLink(addDays(monday, -7));
  const next = isMonth ? monthLink(shiftMonth(monthFirst, 1)) : weekLink(addDays(monday, 7));
  const todayLink = isMonth ? monthLink(today) : weekLink(mondayOf(today));
  const title = isMonth
    ? formatDay(first, { month: "long", year: "numeric" })
    : `${formatDay(days[0]!, { day: "numeric", month: "long" })} – ${formatDay(days[6]!, { day: "numeric", month: "long", year: "numeric" })}`;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-[15px] text-muted">{t("intro")}</p>
      </header>
      <PropertyPicker properties={properties} current={property} path="/calendario" extra={isMonth ? `&vista=mes&mes=${monthFirst.slice(0, 7)}` : `&vista=semana&semana=${monday}`} />

      <div role="group" aria-label={t("view.label")} className="glass-soft flex w-fit gap-1 rounded-full p-1">
        {([["mes", monthLink(today), isMonth], ["semana", weekLink(mondayOf(today)), !isMonth]] as const).map(([key, href, active]) => (
          <Link key={key} href={href} aria-current={active ? "page" : undefined} className={`flex min-h-10 items-center rounded-full px-5 text-[15px] ${active ? "cta font-semibold" : "text-foreground-soft hover:bg-glass-hover"}`}>
            {t(`view.${key}`)}
          </Link>
        ))}
      </div>

      <div className="glass flex flex-col gap-4 rounded-panel p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold capitalize">{title}</h2>
          <div className="flex gap-2">
            <Link href={prev} className={buttonClass("secondary", "!px-4")} aria-label={t(isMonth ? "prevMonth" : "prevWeek")}>‹</Link>
            <Link href={todayLink} className={buttonClass("secondary")}>{t("today")}</Link>
            <Link href={next} className={buttonClass("secondary", "!px-4")} aria-label={t(isMonth ? "nextMonth" : "nextWeek")}>›</Link>
          </div>
        </div>

        <CalendarGrid days={days} today={today} data={data} canBlock={canBlock} month={isMonth} />
      </div>

      {canBlock && targets.length ? (
        <section aria-labelledby="block" className="glass flex max-w-2xl flex-col gap-4 rounded-panel p-6">
          <header className="flex flex-col gap-1">
            <h2 id="block" className="text-lg font-semibold">{t("block.title")}</h2>
            <p className="text-[14px] text-muted">{t("block.hint")}</p>
          </header>
          <BlockForm key={property.id} targets={targets} defaultFrom={days[0]! > today ? days[0]! : today} />
        </section>
      ) : null}
    </div>
  );
}
