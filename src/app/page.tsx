import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Logo } from "@/components/logo";
import { buttonClass } from "@/components/ui/button";
import { brand } from "@/config/brand";

/** Same scheme as the rest of the product: plain http only on *.localhost. */
function hostUrl(host: string): string {
  return `${brand.rootDomain.endsWith("localhost") ? "http" : "https"}://${host}`;
}

/**
 * Front door of the root domain: people pick where to sign in. The panel host is never
 * typed by hand. The platform owner's host is intentionally not linked from here.
 */
export default async function HomePage() {
  const t = await getTranslations("landing");
  const support = brand.support.whatsapp;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col justify-center gap-10 px-5 py-12">
      <header className="flex flex-col gap-4">
        <Logo size={40} className="text-(--foreground)" />
        <h1 className="text-[34px] font-semibold leading-tight tracking-tight">{t("title")}</h1>
        <p className="max-w-xl text-[17px] text-muted">{t("intro", { brand: brand.name })}</p>
      </header>

      <section aria-labelledby="entrar" className="flex flex-col gap-4">
        <h2 id="entrar" className="text-lg font-semibold">{t("chooseTitle")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="glass flex flex-col gap-4 rounded-[28px] p-6">
            <div className="flex flex-col gap-1.5">
              <h3 className="text-xl font-semibold">{t("guest.title")}</h3>
              <p className="text-[15px] text-muted">{t("guest.text")}</p>
            </div>
            <Link href={hostUrl(brand.hosts.account)} className={buttonClass("primary")}>{t("guest.action")}</Link>
          </div>
          <div className="glass flex flex-col gap-4 rounded-[28px] p-6">
            <div className="flex flex-col gap-1.5">
              <h3 className="text-xl font-semibold">{t("host.title")}</h3>
              <p className="text-[15px] text-muted">{t("host.text")}</p>
            </div>
            <Link href={hostUrl(brand.hosts.app)} className={buttonClass("secondary")}>{t("host.action")}</Link>
          </div>
        </div>
      </section>

      {support ? (
        <section aria-labelledby="sumar" className="glass-soft flex flex-col gap-3 rounded-[28px] p-6">
          <h2 id="sumar" className="text-lg font-semibold">{t("joinTitle")}</h2>
          <p className="text-[15px] text-muted">{t("joinText")}</p>
          <div>
            <a href={`https://wa.me/${support}?text=${encodeURIComponent(t("joinMessage"))}`} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary")}>{t("joinAction")}</a>
          </div>
        </section>
      ) : null}
    </main>
  );
}
