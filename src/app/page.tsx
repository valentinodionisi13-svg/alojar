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
const FEATURES = ["site", "calendar", "units", "payments", "bookings", "hold"] as const;
const STEPS = ["one", "two", "three"] as const;
const FAQ = ["q1", "q2", "q3", "q4", "q5"] as const;

export default async function HomePage() {
  const t = await getTranslations("landing");
  const support = brand.support.whatsapp;
  const joinHref = support ? `https://wa.me/${support}?text=${encodeURIComponent(t("joinMessage"))}` : null;
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-16 px-5 py-12 sm:py-16">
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

      <section aria-labelledby="funciones" className="flex flex-col gap-6">
        <h2 id="funciones" className="max-w-xl text-2xl font-semibold tracking-tight">{t("features.title")}</h2>
        <div className="grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((key) => (
            <div key={key} className="flex flex-col gap-1.5 border-t border-line pt-4">
              <h3 className="text-[17px] font-semibold">{t(`features.${key}.title`)}</h3>
              <p className="text-[15px] leading-relaxed text-muted">{t(`features.${key}.text`)}</p>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="pasos" className="glass-soft flex flex-col gap-6 rounded-[28px] p-6 sm:p-8">
        <h2 id="pasos" className="text-2xl font-semibold tracking-tight">{t("steps.title")}</h2>
        <ol className="grid gap-6 sm:grid-cols-3">
          {STEPS.map((key, i) => (
            <li key={key} className="flex flex-col gap-2">
              <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full bg-(--accent) text-sm font-semibold text-(--accent-contrast)">{i + 1}</span>
              <h3 className="text-[17px] font-semibold">{t(`steps.${key}.title`)}</h3>
              <p className="text-[15px] leading-relaxed text-muted">{t(`steps.${key}.text`)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="viajar" className="flex max-w-2xl flex-col gap-2">
        <h2 id="viajar" className="text-2xl font-semibold tracking-tight">{t("guests.title")}</h2>
        <p className="text-[16px] leading-relaxed text-muted">{t("guests.text")}</p>
      </section>

      <section aria-labelledby="faq" className="flex max-w-2xl flex-col gap-3">
        <h2 id="faq" className="text-2xl font-semibold tracking-tight">{t("faq.title")}</h2>
        <div className="flex flex-col divide-y divide-(--line) border-y border-line">
          {FAQ.map((key) => (
            <details key={key} className="group py-4">
              <summary className="cursor-pointer list-none text-[16px] font-medium marker:hidden [&::-webkit-details-marker]:hidden">{t(`faq.${key}.q`)}</summary>
              <p className="pt-2 text-[15px] leading-relaxed text-muted">{t(`faq.${key}.a`)}</p>
            </details>
          ))}
        </div>
      </section>

      {joinHref ? (
        <section aria-labelledby="sumar" className="glass flex flex-col items-start gap-3 rounded-[28px] p-6 sm:p-8">
          <h2 id="sumar" className="text-2xl font-semibold tracking-tight">{t("joinTitle")}</h2>
          <p className="text-[16px] text-muted">{t("joinText")}</p>
          <a href={joinHref} target="_blank" rel="noopener noreferrer" className={buttonClass("primary")}>{t("joinAction")}</a>
        </section>
      ) : null}
    </main>
  );
}
