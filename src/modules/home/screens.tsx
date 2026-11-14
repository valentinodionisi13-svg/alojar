import Link from "next/link";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { buttonClass } from "@/components/ui/button";
import { getMemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/modules/accommodations";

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

  // ---- Today ----
  let today: { arrivals: number; departures: number; staying: number; pending: number } | null = null;
  if (can("bookings.view") && properties?.length) {
    const day = todayIn(properties[0].timezone);
    const count = async (build: (q: ReturnType<typeof base>) => unknown) => {
      const result = (await build(base())) as { count: number | null };
      return result.count ?? 0;
    };
    const base = () => supabase.from("bookings").select("id", { count: "exact", head: true });
    const [arrivals, departures, staying, pending] = await Promise.all([
      count((q) => q.eq("status", "confirmed").eq("check_in", day)),
      count((q) => q.eq("status", "checked_in").eq("check_out", day)),
      count((q) => q.eq("status", "checked_in")),
      count((q) => q.eq("status", "pending_payment")),
    ]);
    today = { arrivals, departures, staying, pending };
  }

  const tiles = today
    ? [
        { key: "arrivals", value: today.arrivals },
        { key: "departures", value: today.departures },
        { key: "staying", value: today.staying },
        { key: "pending", value: today.pending },
      ]
    : [];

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

      {today ? (
        <section aria-labelledby="today" className="flex flex-col gap-3">
          <h2 id="today" className="text-xl font-semibold tracking-tight">{t("today.title")}</h2>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {tiles.map((tile) => (
              <li key={tile.key} className="glass flex flex-col gap-1 rounded-[22px] p-5">
                <span className="text-[34px] font-semibold leading-none tracking-tight">{tile.value}</span>
                <span className="text-[14px] text-muted">{t(`today.${tile.key}`)}</span>
              </li>
            ))}
          </ul>
          <div>
            <Link href="/calendario" className={buttonClass("secondary")}>{t("today.calendar")}</Link>
          </div>
        </section>
      ) : null}
    </div>
  );
}
