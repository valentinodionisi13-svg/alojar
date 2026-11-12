"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { saveSite } from "./actions";
import type { FormState, SiteContent } from "./schemas";
import { ACCENTS, FONT_PAIRS, TEMPLATES, type SectionKey, type TemplateKey } from "./templates";

export type SiteFormValues = {
  propertyId: string;
  subdomain: string;
  template: TemplateKey;
  published: boolean;
  content: SiteContent;
};

/** Shows, hides and reorders the sections. The order travels as JSON in one hidden field. */
function SectionsEditor({ initial }: { initial: { key: SectionKey; visible: boolean }[] }) {
  const t = useTranslations("sites.sections");
  const [items, setItems] = useState(initial);
  const move = (index: number, delta: number) =>
    setItems((list) => {
      const next = [...list];
      const target = index + delta;
      if (target < 0 || target >= next.length) return list;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  const toggle = (index: number) => setItems((list) => list.map((item, i) => (i === index ? { ...item, visible: !item.visible } : item)));

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-medium">{t("title")}</legend>
      <p className="text-[13px] text-muted">{t("hint")}</p>
      <input type="hidden" name="sections" value={JSON.stringify(items)} />
      <ul className="flex flex-col gap-2">
        {items.map((item, index) => (
          <li key={item.key} className="glass-soft flex flex-wrap items-center justify-between gap-2 rounded-control px-3 py-2">
            <label className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="checkbox" checked={item.visible} onChange={() => toggle(index)} className="size-5" />
              {t(`names.${item.key}`)}
            </label>
            <span className="flex gap-1">
              <Button type="button" variant="secondary" disabled={index === 0} onClick={() => move(index, -1)} aria-label={t("up", { name: t(`names.${item.key}`) })}>↑</Button>
              <Button type="button" variant="secondary" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label={t("down", { name: t(`names.${item.key}`) })}>↓</Button>
            </span>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

export function SiteForm({ initial, rootDomain }: { initial: SiteFormValues; rootDomain: string }) {
  const t = useTranslations("sites");
  const [state, action, pending] = useActionState<FormState, FormData>(saveSite, {});
  const fe = state.fieldErrors ?? {};
  const known = (ACCENTS as readonly string[]).includes(initial.content.accent);
  const [accent, setAccent] = useState(initial.content.accent);

  return (
    <form action={action} className="flex flex-col gap-8" noValidate>
      <input type="hidden" name="propertyId" value={initial.propertyId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.done ? <Alert tone="success">{t("saved")}</Alert> : null}

      <section className="glass flex flex-col gap-4 rounded-panel p-6" aria-labelledby="site-address">
        <h2 id="site-address" className="text-lg font-semibold">{t("address.title")}</h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="subdomain" className="text-sm font-medium">{t("address.label")}</label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="subdomain"
              name="subdomain"
              defaultValue={initial.subdomain}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={fe.subdomain ? true : undefined}
              aria-describedby={fe.subdomain ? "subdomain-error" : undefined}
              className="min-h-11 min-w-48 flex-1 glass-input rounded-control px-3 text-[15px] aria-[invalid=true]:border-danger"
            />
            <span className="text-[15px] text-muted">.{rootDomain}</span>
          </div>
          <p className="text-[13px] text-muted">{t("address.hint")}</p>
          {fe.subdomain ? <p id="subdomain-error" className="text-[13px] text-danger">{fe.subdomain}</p> : null}
        </div>
        <label className="flex min-h-11 items-center gap-3 text-[15px]">
          <input type="checkbox" name="published" defaultChecked={initial.published} className="size-5" />
          <span className="flex flex-col"><span>{t("address.published")}</span><span className="text-[13px] text-muted">{t("address.publishedHint")}</span></span>
        </label>
      </section>

      <section className="glass flex flex-col gap-4 rounded-panel p-6" aria-labelledby="site-template">
        <h2 id="site-template" className="text-lg font-semibold">{t("template.title")}</h2>
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="sr-only">{t("template.title")}</legend>
          {TEMPLATES.map((key) => (
            <label key={key} className="glass-soft flex min-h-11 cursor-pointer items-start gap-3 rounded-control p-3 has-[:checked]:ring-2 has-[:checked]:ring-accent">
              <input type="radio" name="template" value={key} defaultChecked={initial.template === key} className="mt-1 size-5" />
              <span className="flex flex-col"><span className="font-medium">{t(`template.names.${key}`)}</span><span className="text-[13px] text-muted">{t(`template.hints.${key}`)}</span></span>
            </label>
          ))}
        </fieldset>
        {fe.template ? <p className="text-[13px] text-danger">{fe.template}</p> : null}
      </section>

      <section className="glass flex flex-col gap-5 rounded-panel p-6" aria-labelledby="site-style">
        <h2 id="site-style" className="text-lg font-semibold">{t("style.title")}</h2>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{t("style.accent")}</legend>
          <div className="flex flex-wrap gap-3">
            {ACCENTS.map((color) => (
              <label key={color} className="relative flex size-11 cursor-pointer items-center justify-center rounded-full has-[:checked]:ring-2 has-[:checked]:ring-foreground has-[:checked]:ring-offset-2" style={{ backgroundColor: color }}>
                <input type="radio" name="accent" value={color} checked={accent.toLowerCase() === color} onChange={() => setAccent(color)} className="sr-only" aria-label={color} />
              </label>
            ))}
          </div>
          <div className="max-w-xs">
            <Field label={t("style.accentCustom")} name="accentCustom" id="accent-custom" autoComplete="off" defaultValue={known ? "" : initial.content.accent} placeholder="#2f6f62" hint={t("style.accentHint")} error={fe.accent} />
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">{t("style.font")}</legend>
          {FONT_PAIRS.map((key) => (
            <label key={key} className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="radio" name="fontPair" value={key} defaultChecked={initial.content.fontPair === key} className="size-5" />
              {t(`style.fonts.${key}`)}
            </label>
          ))}
        </fieldset>
      </section>

      <section className="glass flex flex-col gap-5 rounded-panel p-6" aria-labelledby="site-texts">
        <h2 id="site-texts" className="text-lg font-semibold">{t("texts.title")}</h2>
        <Field label={t("texts.heroTitle")} name="heroTitle" id="hero-title" maxLength={80} defaultValue={initial.content.heroTitle} hint={t("texts.heroTitleHint")} error={fe.heroTitle} />
        <Field label={t("texts.heroSubtitle")} name="heroSubtitle" id="hero-subtitle" maxLength={200} defaultValue={initial.content.heroSubtitle} error={fe.heroSubtitle} />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="about" className="text-sm font-medium">{t("texts.about")}</label>
          <textarea id="about" name="about" rows={5} maxLength={1000} defaultValue={initial.content.about} className="glass-input rounded-control px-3 py-2 text-[15px]" />
          {fe.about ? <p className="text-[13px] text-danger">{fe.about}</p> : null}
        </div>
      </section>

      <section className="glass flex flex-col gap-5 rounded-panel p-6" aria-labelledby="site-contact">
        <h2 id="site-contact" className="text-lg font-semibold">{t("contact.title")}</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("contact.whatsapp")} name="contactWhatsapp" id="contact-whatsapp" inputMode="tel" autoComplete="off" defaultValue={initial.content.contact.whatsapp} hint={t("contact.whatsappHint")} error={fe.contactWhatsapp} />
          <Field label={t("contact.email")} name="contactEmail" id="contact-email" type="email" autoComplete="off" defaultValue={initial.content.contact.email} error={fe.contactEmail} />
          <Field label={t("contact.address")} name="contactAddress" id="contact-address" maxLength={200} defaultValue={initial.content.contact.address} error={fe.contactAddress} />
          <Field label={t("contact.instagram")} name="contactInstagram" id="contact-instagram" maxLength={60} defaultValue={initial.content.contact.instagram} error={fe.contactInstagram} />
        </div>
      </section>

      <section className="glass flex flex-col gap-4 rounded-panel p-6" aria-labelledby="site-sections">
        <h2 id="site-sections" className="sr-only">{t("sections.title")}</h2>
        <SectionsEditor initial={initial.content.sections} />
        {fe.sections ? <p className="text-[13px] text-danger">{fe.sections}</p> : null}
      </section>

      <div><Button type="submit" disabled={pending}>{t("submit")}</Button></div>
    </form>
  );
}
