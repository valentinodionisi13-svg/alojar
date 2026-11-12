import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { LookupForm, SiteShell, loadSite, subdomainFromHost } from "@/modules/sites";

export const instant = false;

/** Where a guest checks the state of a booking with its code. */
export default async function LookupPage({ params }: PageProps<"/sites/[domain]/consultar">) {
  await connection();
  const { domain } = await params;
  const subdomain = subdomainFromHost(domain);
  if (!subdomain) notFound();
  const site = await loadSite(subdomain);
  if (!site) notFound();
  const t = await getTranslations("publicSite.lookup");
  return (
    <SiteShell site={site} skipTo="#consulta">
      <section id="consulta" aria-labelledby="consulta-titulo" className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-10">
        <h1 id="consulta-titulo" className="font-(--heading) text-4xl [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)] [letter-spacing:var(--tracking)]">{t("title")}</h1>
        <p className="text-xl">{t("intro")}</p>
        <LookupForm />
      </section>
    </SiteShell>
  );
}
