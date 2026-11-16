import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { brand } from "@/config/brand";
import { LogoMark } from "@/components/logo";
import { formatMoney } from "@/modules/accommodations";
import { FONTS, THEMES, readableOn } from "./public-theme";
import type { SiteData, StayQuote, UnitTypeView } from "./public-data";
import { Icon } from "./icons";
import type { SceneKind } from "./scene-image";
import { SitePicture } from "./site-picture";
import type { SectionKey, TemplateKey } from "./templates";

export type PublicSearch = { checkIn: string; checkOut: string; guests: number; today: string; error?: string };

const SCENE_BY_TEMPLATE: Record<TemplateKey, SceneKind> = { cabanas: "forest", costa: "sea", urbano: "city", hostel: "hostel", departamentos: "room", boutique: "room" };
const HERO_BY_TEMPLATE = { cabanas: "photo", costa: "photo", urbano: "plain", hostel: "block", departamentos: "plain", boutique: "center" } as const;
const LIST_BY_TEMPLATE = { cabanas: "cards3", costa: "rows", urbano: "table", hostel: "cards2", departamentos: "cards2", boutique: "large" } as const;

type Fact = { icon: string; text: string };
type T = Awaited<ReturnType<typeof getTranslations<"publicSite">>>;
type Label = (key: string) => string;

/** Everything a card needs to show one accommodation, whichever layout draws it. */
type UnitView = {
  unit: UnitTypeView;
  price: string;
  priceNote: string;
  facts: Fact[];
  action: { href: string; label: string } | null;
  blocked: string | null;
};

function describeUnit(unit: UnitTypeView, site: SiteData, quote: StayQuote | undefined, search: PublicSearch, t: T, label: Label): UnitView {
  const currency = site.property.currency;
  const facts: Fact[] = [{ icon: "people", text: t("upTo", { n: unit.max_guests }) }];
  if (unit.bedrooms) facts.push({ icon: "bed", text: t("bedrooms", { n: unit.bedrooms }) });
  facts.push(...unit.amenities.slice(0, 3).map((key) => ({ icon: key, text: label(key) })));

  const base = { unit, facts };
  if (!quote) {
    return {
      ...base,
      price: unit.from_price_minor ? t("fromPrice", { price: formatMoney(unit.from_price_minor, currency) }) : t("askPrice"),
      priceNote: "",
      action: { href: "#buscar", label: t("pickDates") },
      blocked: null,
    };
  }
  if (!quote.ok) {
    const reason =
      quote.reason === "min_nights" ? t("minNights", { n: quote.minNights ?? 1 })
      : quote.reason === "no_rate" ? t("askPrice")
      : quote.reason === "unknown" ? t("quoteFailed")
      : null;
    return { ...base, price: "", priceNote: "", action: null, blocked: reason ?? t("quoteFailed") };
  }
  if (search.guests > quote.maxGuests) return { ...base, price: "", priceNote: "", action: null, blocked: t("tooMany", { n: quote.maxGuests }) };
  if (quote.freeUnits < 1) return { ...base, price: "", priceNote: "", action: null, blocked: t("unavailable") };
  const params = new URLSearchParams({ tipo: unit.id, llegada: search.checkIn, salida: search.checkOut, personas: String(search.guests) });
  return {
    ...base,
    price: formatMoney(quote.totalMinor, currency),
    priceNote: t("forNights", { n: quote.nights }),
    action: { href: `/reservar?${params.toString()}`, label: t("reserve") },
    blocked: null,
  };
}

function Button({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={href}
      // Inline because the global `a { color: inherit }` rule would beat the utility class.
      style={{ color: "var(--on-main)" }}
      className={`inline-flex min-h-12 items-center justify-center bg-(--main) px-6 text-lg font-semibold no-underline [border-radius:var(--radius)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-(--ink) ${className}`}
    >
      {children}
    </a>
  );
}

function ActionOrReason({ view, className = "" }: { view: UnitView; className?: string }) {
  if (view.action) return <Button href={view.action.href} className={className}>{view.action.label}</Button>;
  return <p className="text-base font-semibold text-(--ink)">{view.blocked}</p>;
}

function SearchForm({ search, template, t }: { search: PublicSearch; template: TemplateKey; t: T }) {
  const field = "min-h-12 w-full border border-black/20 bg-white px-3 text-lg text-neutral-900 [border-radius:calc(var(--radius)/2)]";
  return (
    <form id="buscar" method="get" action="#alojamientos" className="flex scroll-mt-20 flex-col gap-4 bg-(--surface) p-5 text-(--ink) [border:var(--line)] [border-radius:var(--radius)] sm:flex-row sm:items-end">
      <label className="flex flex-1 flex-col gap-1.5 text-base font-medium">
        {t("checkIn")}
        <input type="date" name="llegada" required min={search.today} defaultValue={search.checkIn} className={field} />
      </label>
      <label className="flex flex-1 flex-col gap-1.5 text-base font-medium">
        {t("checkOut")}
        <input type="date" name="salida" required min={search.checkIn || search.today} defaultValue={search.checkOut} className={field} />
      </label>
      <label className="flex flex-col gap-1.5 text-base font-medium sm:w-32">
        {t("guests")}
        <input type="number" name="personas" min={1} max={30} defaultValue={search.guests} className={field} />
      </label>
      <button type="submit" data-template={template} className="min-h-12 cursor-pointer bg-(--main) px-6 text-lg font-semibold text-(--on-main) [border-radius:var(--radius)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-(--ink)">
        {t("search")}
      </button>
      {search.error ? <p role="alert" className="text-base font-semibold text-red-800 sm:basis-full">{search.error}</p> : null}
    </form>
  );
}

function Hero({ site, search, t }: { site: SiteData; search: PublicSearch; t: T }) {
  const template = site.template;
  const variant = HERO_BY_TEMPLATE[template];
  const title = site.content.heroTitle || site.property.name;
  const subtitle = site.content.heroSubtitle;
  const heading = "font-(--heading) [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)] [letter-spacing:var(--tracking)] leading-tight text-balance";

  if (variant === "photo") {
    return (
      <section aria-labelledby="titulo" className="relative isolate mb-16">
        <div className="absolute inset-0 -z-10 overflow-hidden">
          <SitePicture path={site.content.media.cover} scene={SCENE_BY_TEMPLATE[template]} className="size-full" priority />
          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/35 to-black/20" />
        </div>
        <div className="mx-auto flex max-w-5xl flex-col gap-10 px-5 pt-24 text-white sm:pt-36">
          <div className="hero-rise flex max-w-2xl flex-col gap-4">
            <h1 id="titulo" className={`${heading} text-5xl sm:text-7xl`}>{title}</h1>
            {subtitle ? <p className="text-xl sm:text-2xl">{subtitle}</p> : null}
          </div>
          <div className="relative z-10 -mb-16 shadow-2xl [border-radius:var(--radius)]"><SearchForm search={search} template={template} t={t} /></div>
        </div>
      </section>
    );
  }
  if (variant === "block") {
    return (
      <section aria-labelledby="titulo" className="mx-auto flex max-w-5xl flex-col gap-6 px-5 py-10">
        <div className="hero-rise flex flex-col gap-3 bg-(--main) p-6 text-(--on-main) shadow-[8px_8px_0_var(--ink)] [border:var(--line)] sm:p-12">
          <h1 id="titulo" className={`${heading} text-4xl sm:text-6xl`}>{title}</h1>
          {subtitle ? <p className="text-xl font-bold">{subtitle}</p> : null}
        </div>
        <SearchForm search={search} template={template} t={t} />
      </section>
    );
  }
  if (variant === "center") {
    return (
      <section aria-labelledby="titulo" className="mx-auto flex max-w-4xl flex-col items-center gap-8 px-5 py-12 text-center">
        <div className="hero-rise flex flex-col items-center gap-3">
          <h1 id="titulo" className={`${heading} text-4xl text-(--main) sm:text-6xl`}>{title}</h1>
          <span aria-hidden="true" className="h-0.5 w-24 bg-(--main)" />
          {subtitle ? <p className="max-w-xl text-xl">{subtitle}</p> : null}
        </div>
        <SitePicture path={site.content.media.cover} scene={SCENE_BY_TEMPLATE[template]} className="aspect-[16/8] w-full [border:var(--line)]" priority />
        <div className="w-full text-left"><SearchForm search={search} template={template} t={t} /></div>
      </section>
    );
  }
  return (
    <section aria-labelledby="titulo" className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-12">
      <div className="hero-rise flex max-w-2xl flex-col gap-3">
        <h1 id="titulo" className={`${heading} text-4xl sm:text-6xl`}>{title}</h1>
        {subtitle ? <p className="text-xl text-(--muted)">{subtitle}</p> : null}
      </div>
      <SearchForm search={search} template={template} t={t} />
    </section>
  );
}

function Facts({ facts }: { facts: Fact[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-base text-(--muted)">
      {facts.map((f) => (
        <li key={f.text} className="flex items-center gap-1.5"><Icon name={f.icon} className="size-5 shrink-0 text-(--main)" />{f.text}</li>
      ))}
    </ul>
  );
}

function MorePhotos({ photos, unit, t }: { photos: string[]; unit: string; t: T }) {
  if (photos.length === 0) return null;
  return (
    <details className="mt-1">
      <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold underline underline-offset-4">{t("morePhotos", { n: photos.length })}</summary>
      <ul className="mt-2 grid grid-cols-2 gap-2">
        {photos.map((p, i) => (
          <li key={p}><SitePicture path={p} scene="room" alt={t("unitPhotoAlt", { unit, n: i + 2 })} sizes="(min-width: 640px) 25vw, 50vw" className="aspect-[4/3] w-full [border-radius:var(--radius)]" /></li>
        ))}
      </ul>
    </details>
  );
}

function Units({ site, views, t }: { site: SiteData; views: UnitView[]; t: T }) {
  const layout = LIST_BY_TEMPLATE[site.template];
  const scene = SCENE_BY_TEMPLATE[site.template];
  const photosOf = (v: UnitView) => site.content.media.units[v.unit.id] ?? [];
  const more = (v: UnitView) => <MorePhotos photos={layout === "table" ? photosOf(v) : photosOf(v).slice(1)} unit={v.unit.name} t={t} />;
  const heading = "font-(--heading) [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)] [letter-spacing:var(--tracking)]";
  const card = "flex flex-col overflow-hidden bg-(--surface) [border:var(--line)] [border-radius:var(--radius)]";
  const hard = site.template === "hostel" ? "shadow-[6px_6px_0_var(--ink)]" : "";

  let list: ReactNode;
  if (views.length === 0) {
    list = <p className="text-lg text-(--muted)">{t("noUnits")}</p>;
  } else if (layout === "table") {
    list = (
      <ul className="flex flex-col [border:var(--line)] [border-radius:var(--radius)]">
        {views.map((v, i) => (
          <li key={v.unit.id} className={`flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between ${i % 2 ? "" : "bg-(--second)/40"}`}>
            <div className="flex flex-col gap-1">
              <h3 className={`${heading} text-xl`}>{v.unit.name}</h3>
              <Facts facts={v.facts} />
                {more(v)}
            </div>
            <div className="flex flex-col gap-2 sm:items-end">
              <p className="text-xl font-bold text-(--main)">{v.price}<span className="ml-2 text-base font-normal text-(--muted)">{v.priceNote}</span></p>
              <ActionOrReason view={v} />
            </div>
          </li>
        ))}
      </ul>
    );
  } else if (layout === "rows") {
    list = (
      <ul className="flex flex-col gap-4">
        {views.map((v) => (
          <li key={v.unit.id} className={`${card} sm:flex-row`}>
            <SitePicture path={photosOf(v)[0]} scene={scene} alt={t("unitPhotoAlt", { unit: v.unit.name, n: 1 })} sizes="(min-width: 640px) 288px, 100vw" className="aspect-[16/10] w-full sm:aspect-auto sm:w-72 sm:shrink-0" />
            <div className="flex flex-1 flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
              <div className="flex flex-col gap-1.5">
                <h3 className={`${heading} text-2xl`}>{v.unit.name}</h3>
                {v.unit.description ? <p className="text-base">{v.unit.description}</p> : null}
                <Facts facts={v.facts} />
                {more(v)}
              </div>
              <div className="flex flex-col gap-2 sm:items-end">
                <p className="text-2xl font-bold text-(--main)">{v.price}</p>
                {v.priceNote ? <p className="text-base text-(--muted)">{v.priceNote}</p> : null}
                <ActionOrReason view={v} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    );
  } else if (layout === "large") {
    list = (
      <ul className="flex flex-col gap-10">
        {views.map((v) => (
          <li key={v.unit.id} className="flex flex-col gap-4">
            <SitePicture path={photosOf(v)[0]} scene={scene} alt={t("unitPhotoAlt", { unit: v.unit.name, n: 1 })} className="aspect-[16/8] w-full [border:var(--line)]" />
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div className="flex flex-col gap-1.5">
                <h3 className={`${heading} text-3xl`}>{v.unit.name}</h3>
                {v.unit.description ? <p className="max-w-xl text-lg">{v.unit.description}</p> : null}
                <Facts facts={v.facts} />
                {more(v)}
              </div>
              <div className="flex flex-col gap-2 sm:items-end">
                <p className="text-2xl font-bold text-(--main)">{v.price}</p>
                {v.priceNote ? <p className="text-base text-(--muted)">{v.priceNote}</p> : null}
                <ActionOrReason view={v} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    );
  } else {
    const cols = layout === "cards3" ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2";
    list = (
      <ul className={`grid gap-6 ${cols}`}>
        {views.map((v) => (
          <li key={v.unit.id} className={`${card} ${hard}`}>
            <SitePicture path={photosOf(v)[0]} scene={scene} alt={t("unitPhotoAlt", { unit: v.unit.name, n: 1 })} sizes="(min-width: 1024px) 336px, (min-width: 640px) 50vw, 100vw" className="aspect-[16/10] w-full" />
            <div className="flex flex-1 flex-col justify-between gap-4 p-5">
              <div className="flex flex-col gap-1.5">
                <h3 className={`${heading} text-2xl`}>{v.unit.name}</h3>
                {v.unit.description ? <p className="text-base">{v.unit.description}</p> : null}
                <Facts facts={v.facts} />
                {more(v)}
              </div>
              <div className="flex flex-col gap-2">
                <p className="text-2xl font-bold text-(--main)">{v.price}<span className="ml-2 text-base font-normal text-(--muted)">{v.priceNote}</span></p>
                <ActionOrReason view={v} className="w-full" />
              </div>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section id="alojamientos" aria-labelledby="alojamientos-titulo" className="mx-auto flex w-full max-w-5xl scroll-mt-20 flex-col gap-6 px-5 py-10">
      <h2 id="alojamientos-titulo" className={`${heading} text-3xl`}>{t("units")}</h2>
      {list}
    </section>
  );
}

function Plain({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-titulo`} className="mx-auto flex w-full max-w-5xl scroll-mt-20 flex-col gap-4 px-5 py-10">
      <h2 id={`${id}-titulo`} className="font-(--heading) text-3xl [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)] [letter-spacing:var(--tracking)]">{title}</h2>
      {children}
    </section>
  );
}

function Highlights({ site, t }: { site: SiteData; t: T }) {
  const pay = [site.payment.mercadopago ? "Mercado Pago" : null, site.payment.transfer ? t("transferName") : null].filter(Boolean).join(" · ");
  const items = [
    { icon: "calendar", title: t("hlDirectTitle"), text: t("hlDirectText") },
    { icon: "card", title: t("hlPayTitle"), text: pay || t("hlPayFallback") },
    { icon: "shield", title: t("hlHoldTitle"), text: t("hlHoldText") },
  ];
  return (
    <section aria-label={t("highlights")} className="mx-auto max-w-5xl px-5 pt-6">
      <ul className="grid gap-4 sm:grid-cols-3">
        {items.map((i) => (
          <li key={i.title} className="flex items-start gap-3">
            <span className="flex size-12 shrink-0 items-center justify-center bg-(--main) text-(--on-main) [border-radius:var(--radius)]"><Icon name={i.icon} /></span>
            <span className="flex flex-col"><strong className="text-lg">{i.title}</strong><span className="text-base text-(--muted)">{i.text}</span></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Steps({ t }: { t: T }) {
  const steps = [
    { icon: "calendar", title: t("step1Title"), text: t("step1Text") },
    { icon: "user", title: t("step2Title"), text: t("step2Text") },
    { icon: "card", title: t("step3Title"), text: t("step3Text") },
  ];
  return (
    <Plain id="como-reservar" title={t("howTitle")}>
      <ol className="grid gap-4 sm:grid-cols-3">
        {steps.map((st, i) => (
          <li key={st.title} className="flex flex-col gap-2 bg-(--surface) p-5 [border:var(--line)] [border-radius:var(--radius)]">
            <span className="flex items-center gap-3">
              <span className="flex size-10 items-center justify-center bg-(--main) text-lg font-bold text-(--on-main) [border-radius:var(--radius)]">{i + 1}</span>
              <Icon name={st.icon} className="size-7 text-(--main)" />
            </span>
            <h3 className="text-xl font-semibold">{st.title}</h3>
            <p className="text-base text-(--muted)">{st.text}</p>
          </li>
        ))}
      </ol>
    </Plain>
  );
}

function Faq({ site, t }: { site: SiteData; t: T }) {
  const methods = [site.payment.mercadopago ? t("faqMercadoPago") : null, site.payment.transfer ? t("faqTransfer") : null].filter(Boolean).join(" ");
  const amount = site.payment.charge_mode === "full" ? t("faqFull") : t("faqDeposit", { percent: site.payment.deposit_percent ?? 0 });
  const items = [
    { q: t("faqHowQ"), a: t("faqHowA") },
    { q: t("faqPayQ"), a: `${amount} ${methods}`.trim() },
    { q: t("faqHoldQ"), a: t("faqHoldA") },
  ];
  return (
    <Plain id="preguntas" title={t("faq")}>
      <div className="flex flex-col gap-3">
        {items.map((item) => (
          <details key={item.q} className="bg-(--surface) px-5 py-3 [border:var(--line)] [border-radius:var(--radius)]">
            <summary className="min-h-11 cursor-pointer py-2 text-lg font-semibold">{item.q}</summary>
            <p className="pb-2 text-lg">{item.a}</p>
          </details>
        ))}
      </div>
    </Plain>
  );
}

export function themeVars(site: SiteData): CSSProperties {
  const theme = THEMES[site.template];
  const font = FONTS[site.content.fontPair];
  const main = site.content.accent;
  return {
    "--bg": theme.bg, "--surface": theme.surface, "--ink": theme.ink, "--muted": theme.muted,
    "--main": main, "--on-main": readableOn(main), "--second": theme.second,
    "--radius": theme.radius, "--line": theme.line,
    "--heading": font.heading, "--heading-weight": font.headingWeight, "--heading-transform": font.headingTransform, "--tracking": font.tracking,
  } as CSSProperties;
}

/** Look shared by every public page of a site: theme, header with navigation and contact footer. */
export async function SiteShell({ site, skipTo = "#alojamientos", children }: { site: SiteData; skipTo?: string; children: ReactNode }) {
  const t = await getTranslations("publicSite");
  const { contact } = site.content;
  const whatsappHref = contact.whatsapp ? `https://wa.me/${contact.whatsapp}` : "";
  const hasContact = Boolean(contact.whatsapp || contact.email || contact.address || contact.instagram);
  return (
    <div style={themeVars(site)} className="min-h-screen bg-(--bg) text-lg text-(--ink)">
      <title>{site.property.name}</title>
      <a href={skipTo} className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3 focus:text-black">{t("skip")}</a>
      <header className="bg-(--surface) [border-bottom:var(--line)]">
        <nav aria-label={t("menu")} className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-3">
          <Link href="/" className="flex min-h-11 items-center gap-3 font-(--heading) text-xl [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)]">
            {site.content.media.logo ? <SitePicture path={site.content.media.logo} scene="room" fit="contain" alt={t("logoAlt", { name: site.property.name })} sizes="160px" className="h-10 w-28" /> : null}
            {site.content.media.logo ? <span className="sr-only">{site.property.name}</span> : site.property.name}
          </Link>
          <span className="flex gap-5 text-base font-medium">
            <Link href="/#alojamientos" className="flex min-h-11 items-center underline-offset-4 hover:underline">{t("units")}</Link>
            <Link href="/consultar" className="flex min-h-11 items-center underline-offset-4 hover:underline">{t("myBooking")}</Link>
            {hasContact ? <a href="#contacto" className="flex min-h-11 items-center underline-offset-4 hover:underline">{t("contact")}</a> : null}
          </span>
        </nav>
      </header>
      <main>{children}</main>
      <footer id="contacto" className="mt-8 bg-(--surface) [border-top:var(--line)]">
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-5 py-10">
          {hasContact ? (
            <div className="flex flex-col gap-3">
              <h2 className="font-(--heading) text-2xl [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)]">{t("contact")}</h2>
              <div className="flex flex-wrap gap-3">
                {whatsappHref ? <Button href={whatsappHref}>{t("whatsapp")}</Button> : null}
                {contact.email ? <a href={`mailto:${contact.email}`} className="flex min-h-12 items-center text-lg underline">{contact.email}</a> : null}
                {contact.instagram ? <span className="flex min-h-12 items-center text-lg">Instagram: {contact.instagram}</span> : null}
              </div>
              {contact.address ? <p className="text-lg">{contact.address}</p> : null}
            </div>
          ) : null}
          <p className="flex items-center gap-2 text-base text-(--muted)"><LogoMark size={20} />{t("madeWith", { brand: brand.name })}</p>
        </div>
      </footer>
    </div>
  );
}

/** The public page of one property: a template look, the sections the owner chose, and an availability search. */
export async function PublicSite({ site, quotes, search }: { site: SiteData; quotes: Record<string, StayQuote>; search: PublicSearch }) {
  const t = await getTranslations("publicSite");
  const tAmenities = await getTranslations("accommodations.amenities");
  const label: Label = (key) => (tAmenities.has(key as never) ? tAmenities(key as never) : key);

  const views = site.unit_types.map((unit) => describeUnit(unit, site, quotes[unit.id], search, t, label));
  const { contact, about } = site.content;
  const amenities = [...new Set(site.unit_types.flatMap((u) => u.amenities))];

  const sections: Record<SectionKey, ReactNode> = {
    hero: (
      <div key="hero">
        <Hero site={site} search={search} t={t} />
        <Highlights site={site} t={t} />
        {about ? (
          <section aria-label={t("about")} className="mx-auto max-w-5xl px-5 pt-8 pb-4"><p className="max-w-3xl whitespace-pre-line text-xl leading-relaxed">{about}</p></section>
        ) : null}
      </div>
    ),
    accommodations: <Units key="accommodations" site={site} views={views} t={t} />,
    gallery: site.content.media.gallery.length ? (
      <Plain key="gallery" id="galeria" title={t("gallery")}>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {site.content.media.gallery.map((p, i) => (
            <li key={p}><SitePicture path={p} scene="room" alt={t("galleryAlt", { name: site.property.name, n: i + 1 })} sizes="(min-width: 640px) 33vw, 50vw" className="aspect-[4/3] w-full [border-radius:var(--radius)]" /></li>
          ))}
        </ul>
      </Plain>
    ) : null,
    amenities: amenities.length ? (
      <Plain key="amenities" id="servicios" title={t("amenities")}>
        <ul className="flex flex-wrap gap-3">
          {amenities.map((a) => <li key={a} className="flex items-center gap-2 bg-(--surface) px-4 py-2.5 text-lg [border:var(--line)] [border-radius:var(--radius)]"><Icon name={a} className="size-6 text-(--main)" />{label(a)}</li>)}
        </ul>
      </Plain>
    ) : null,
    location: contact.address ? (
      <Plain key="location" id="ubicacion" title={t("location")}>
        <p className="flex items-center gap-2 text-xl"><Icon name="pin" className="size-7 shrink-0 text-(--main)" />{contact.address}</p>
        <div><Button href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${contact.address}`)}`}>{t("openMap")}</Button></div>
      </Plain>
    ) : null,
    faq: <div key="faq"><Steps t={t} /><Faq site={site} t={t} /></div>,
  };

  return <SiteShell site={site}>{site.content.sections.filter((s) => s.visible).map((s) => sections[s.key])}</SiteShell>;
}
