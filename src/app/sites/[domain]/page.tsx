import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { brand } from "@/config/brand";
import { todayIn } from "@/modules/accommodations";
import { PublicSite, loadSite, quoteSiteStay, type StayQuote } from "@/modules/sites";

// A customer domain must be verified and attached before it serves anything: today only platform subdomains do.
function subdomainOf(domain: string): string | null {
  const suffix = `.${brand.rootDomain}`;
  const host = decodeURIComponent(domain).toLowerCase();
  return host.endsWith(suffix) ? host.slice(0, -suffix.length) : null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: string | undefined): value is string =>
  Boolean(value && DATE.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()));

export default async function SiteHome({ params, searchParams }: PageProps<"/sites/[domain]">) {
  await connection();
  const { domain } = await params;
  const subdomain = subdomainOf(domain);
  if (!subdomain) notFound();
  const site = await loadSite(subdomain);
  if (!site) notFound();

  const query = await searchParams;
  const pick = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const today = todayIn(site.property.timezone);
  const checkIn = pick("llegada");
  const checkOut = pick("salida");
  const guests = Math.min(30, Math.max(1, Number.parseInt(pick("personas") ?? "2", 10) || 2));
  const searching = validDate(checkIn) && validDate(checkOut);

  const t = await getTranslations("publicSite");
  let error: string | undefined;
  if (searching && checkOut <= checkIn) error = t("errors.invalid_dates");
  else if (searching && checkIn < today) error = t("errors.check_in_in_past");

  const quotes: Record<string, StayQuote> = {};
  if (searching && !error) {
    const results = await Promise.all(site.unit_types.map((u) => quoteSiteStay(subdomain, u.id, checkIn, checkOut)));
    site.unit_types.forEach((u, i) => (quotes[u.id] = results[i]));
  }

  return (
    <PublicSite
      site={site}
      quotes={quotes}
      search={{ checkIn: searching ? checkIn : "", checkOut: searching ? checkOut : "", guests, today, error }}
    />
  );
}

// Access gates must resolve before anything is sent: a 404 has to be a real 404.
export const instant = false;
