import { notFound } from "next/navigation";
import { brand } from "@/config/brand";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { formatDay, formatMoney, todayIn } from "@/modules/accommodations";
import { GuestAuth, getGuest, signOutGuest } from "@/modules/guest-accounts";
import { BookingForm, SiteShell, loadSite, quoteSiteStay, subdomainFromHost } from "@/modules/sites";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Where a guest confirms a stay: summary of what they chose, their details and how they pay. */
export default async function BookingPage({ params, searchParams }: PageProps<"/sites/[domain]/reservar">) {
  await connection();
  const { domain } = await params;
  const subdomain = subdomainFromHost(domain);
  if (!subdomain) notFound();
  const site = await loadSite(subdomain);
  if (!site) notFound();

  const q = await searchParams;
  const one = (key: string) => (typeof q[key] === "string" ? (q[key] as string) : "");
  const unitTypeId = one("tipo");
  const checkIn = one("llegada");
  const checkOut = one("salida");
  const guests = Math.min(30, Math.max(1, Number.parseInt(one("personas"), 10) || 1));
  const unit = site.unit_types.find((u) => u.id === unitTypeId);
  const t = await getTranslations("publicSite.booking");

  const valid = UUID.test(unitTypeId) && DATE.test(checkIn) && DATE.test(checkOut) && checkOut > checkIn && checkIn >= todayIn(site.property.timezone);
  const quote = valid && unit ? await quoteSiteStay(subdomain, unit.id, checkIn, checkOut) : null;
  const back = `/?${new URLSearchParams({ llegada: checkIn, salida: checkOut, personas: String(guests) }).toString()}#alojamientos`;
  const bookable = quote?.ok && quote.freeUnits > 0 && guests <= quote.maxGuests;
  const guest = await getGuest();
  const here = `/reservar?${new URLSearchParams({ tipo: unitTypeId, llegada: checkIn, salida: checkOut, personas: String(guests) }).toString()}`;
  const methods = ([site.payment.mercadopago ? "mercadopago" : null, site.payment.transfer ? "transfer" : null] as const).filter((m) => m !== null);

  return (
    <SiteShell site={site} skipTo="#reserva">
      <section id="reserva" aria-labelledby="reserva-titulo" className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-5 py-10">
        <a href={back} className="flex min-h-11 items-center text-lg underline">{t("back")}</a>
        <h1 id="reserva-titulo" className="font-(--heading) text-4xl [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)] [letter-spacing:var(--tracking)]">{t("title")}</h1>

        {!unit || !quote ? (
          <p className="text-xl">{t("incomplete")}</p>
        ) : !bookable ? (
          <p role="alert" className="text-xl font-semibold">{t("notBookable")}</p>
        ) : methods.length === 0 ? (
          <p className="text-xl font-semibold">{t("noMethods")}</p>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 bg-(--surface) p-5 text-lg [border:var(--line)] [border-radius:var(--radius)]">
              <dt className="text-(--muted)">{t("summary.unit")}</dt><dd className="font-semibold">{unit.name}</dd>
              <dt className="text-(--muted)">{t("summary.dates")}</dt><dd className="font-semibold">{formatDay(checkIn, { day: "numeric", month: "long" })} → {formatDay(checkOut, { day: "numeric", month: "long" })}</dd>
              <dt className="text-(--muted)">{t("summary.guests")}</dt><dd className="font-semibold">{guests}</dd>
              <dt className="text-(--muted)">{t("summary.total")}</dt><dd className="font-semibold">{formatMoney(quote.totalMinor, site.property.currency)} · {t("nights", { n: quote.nights })}</dd>
            </dl>
            {guest ? (
              <section aria-labelledby="cuenta" className="flex flex-col gap-3 bg-(--surface) p-5 [border:var(--line)] [border-radius:var(--radius)]">
                <h2 id="cuenta" className="text-xl font-semibold">{t("account.signedInAs", { name: `${guest.firstName} ${guest.lastName}` })}</h2>
                <p className="text-lg">{t("account.contactNote", { phone: guest.phone, email: guest.email })}</p>
                <form action={signOutGuest}>
                  <input type="hidden" name="next" value={here} />
                  <button type="submit" className="min-h-11 cursor-pointer text-lg underline">{t("account.notYou")}</button>
                </form>
              </section>
            ) : (
              <section aria-labelledby="cuenta" className="flex flex-col gap-4">
                <h2 id="cuenta" className="font-(--heading) text-2xl [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)]">{t("account.title")}</h2>
                <p className="text-lg">{t("account.intro", { brand: brand.name })}</p>
                <GuestAuth next={here} skin="site" />
              </section>
            )}
            {guest ? <BookingForm unitTypeId={unit.id} checkIn={checkIn} checkOut={checkOut} guests={guests} methods={[...methods]} dueNow={formatMoney(quote.dueNowMinor, site.property.currency)} /> : null}
          </>
        )}
      </section>
    </SiteShell>
  );
}

export const instant = false;
