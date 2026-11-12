"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { saveSite } from "./actions";
import type { FormState, SiteContent } from "./schemas";
import { TemplatePreview } from "./template-preview";
import { ACCENTS, FONT_PAIRS, TEMPLATES, type SectionKey, type TemplateKey } from "./templates";

export type SiteFormValues = {
  propertyId: string;
  subdomain: string;
  template: TemplateKey;
  published: boolean;
  content: SiteContent;
};

/** A numbered step: the editor is a short sequence, so people always know where they are. */
function Step({ id, number, title, help, children }: { id: string; number: number; title: string; help?: string; children: React.ReactNode }) {
  const t = useTranslations("sites");
  return (
    <section className="glass flex flex-col gap-5 rounded-panel p-5 sm:p-7" aria-labelledby={id}>
      <header className="flex items-start gap-4">
        <span aria-hidden="true" className="cta flex size-11 shrink-0 items-center justify-center rounded-full text-lg font-semibold text-accent-contrast">{number}</span>
        <div className="flex flex-col gap-1">
          <h2 id={id} className="text-xl font-semibold leading-tight"><span className="sr-only">{t("step", { number })}: </span>{title}</h2>
          {help ? <p className="text-base text-muted">{help}</p> : null}
        </div>
      </header>
      {children}
    </section>
  );
}

const FONT_SAMPLE: Record<string, string> = {
  classic: "font-serif text-2xl",
  modern: "font-sans text-2xl font-medium",
  strong: "font-sans text-2xl font-extrabold uppercase tracking-tight",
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
    <div className="flex flex-col gap-3">
      <input type="hidden" name="sections" value={JSON.stringify(items)} />
      <ul className="flex flex-col gap-2">
        {items.map((item, index) => (
          <li key={item.key} className="glass-soft flex flex-wrap items-center justify-between gap-3 rounded-control px-4 py-2">
            <label className="flex min-h-12 flex-1 cursor-pointer items-center gap-3 text-base">
              <input type="checkbox" checked={item.visible} onChange={() => toggle(index)} className="size-6" />
              <span className="flex flex-col">
                <span className="font-medium">{t(`names.${item.key}`)}</span>
                <span className="text-sm text-muted">{item.visible ? t("shown") : t("hidden")}</span>
              </span>
            </label>
            <span className="flex gap-2">
              <Button type="button" variant="secondary" disabled={index === 0} onClick={() => move(index, -1)} aria-label={t("up", { name: t(`names.${item.key}`) })}>↑ {t("upShort")}</Button>
              <Button type="button" variant="secondary" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label={t("down", { name: t(`names.${item.key}`) })}>↓ {t("downShort")}</Button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SiteForm({ initial, rootDomain }: { initial: SiteFormValues; rootDomain: string }) {
  const t = useTranslations("sites");
  const [state, action, pending] = useActionState<FormState, FormData>(saveSite, {});
  const fe = state.fieldErrors ?? {};
  const [accent, setAccent] = useState(initial.content.accent);
  const inputClass = "min-h-12 glass-input rounded-control px-3 text-base";

  return (
    <form action={action} className="flex flex-col gap-6" noValidate>
      <input type="hidden" name="propertyId" value={initial.propertyId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      {fe.subdomain ? <Alert>{t("address.fixThis")}</Alert> : null}
      {state.done ? <Alert tone="success">{t("saved")}</Alert> : null}

      <Step id="site-template" number={1} title={t("template.title")} help={t("template.help")}>
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">{t("template.title")}</legend>
          {TEMPLATES.map((key) => (
            <label key={key} className="glass-soft group relative flex cursor-pointer flex-col gap-3 rounded-panel p-3 transition-shadow has-[:checked]:ring-4 has-[:checked]:ring-accent has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2">
              <input type="radio" name="template" value={key} defaultChecked={initial.template === key} className="peer sr-only" />
              <TemplatePreview template={key} />
              <span className="flex items-start justify-between gap-2 px-1">
                <span className="flex flex-col gap-0.5">
                  <span className="text-lg font-semibold">{t(`template.names.${key}`)}</span>
                  <span className="text-[15px] text-muted">{t(`template.hints.${key}`)}</span>
                </span>
                <span className="cta hidden shrink-0 rounded-full px-3 py-1 text-sm font-medium text-accent-contrast group-has-[:checked]:inline-block">{t("template.chosen")}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {fe.template ? <p className="text-base text-danger">{fe.template}</p> : null}
      </Step>

      <Step id="site-style" number={2} title={t("style.title")} help={t("style.help")}>
        <fieldset className="flex flex-col gap-4">
          <legend className="text-base font-medium">{t("style.accent")}</legend>
          <div className="flex flex-wrap items-center gap-4">
            <label className="glass-soft flex cursor-pointer items-center gap-4 rounded-control p-3 pr-5">
              <input
                type="color"
                name="accent"
                value={accent.toLowerCase()}
                onChange={(event) => setAccent(event.target.value)}
                aria-label={t("style.picker")}
                className="h-16 w-20 cursor-pointer rounded-control border-0 bg-transparent p-0"
              />
              <span className="flex flex-col">
                <span className="text-base font-medium">{t("style.pickerTitle")}</span>
                <span className="text-sm text-muted">{t("style.pickerHint")}</span>
              </span>
            </label>
            <span className="rounded-full px-5 py-3 text-base font-semibold text-white" style={{ backgroundColor: accent }} aria-hidden="true">{t("style.preview")}</span>
          </div>
          {fe.accent ? <p className="text-base text-danger">{fe.accent}</p> : null}
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted">{t("style.quick")}</p>
            <div className="flex flex-wrap gap-3">
              {ACCENTS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setAccent(color)}
                  aria-label={t(`style.colors.${color.slice(1)}`)}
                  aria-pressed={accent.toLowerCase() === color}
                  className="flex size-12 items-center justify-center rounded-full text-xl font-bold text-white aria-pressed:ring-4 aria-pressed:ring-foreground aria-pressed:ring-offset-2"
                  style={{ backgroundColor: color }}
                >
                  {accent.toLowerCase() === color ? "✓" : ""}
                </button>
              ))}
            </div>
          </div>
        </fieldset>
        <fieldset className="flex flex-col gap-3">
          <legend className="text-base font-medium">{t("style.font")}</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            {FONT_PAIRS.map((key) => (
              <label key={key} className="glass-soft flex cursor-pointer flex-col gap-1 rounded-control p-4 has-[:checked]:ring-4 has-[:checked]:ring-accent">
                <input type="radio" name="fontPair" value={key} defaultChecked={initial.content.fontPair === key} className="sr-only" />
                <span className={FONT_SAMPLE[key]}>{t("style.sample")}</span>
                <span className="text-[15px] text-muted">{t(`style.fonts.${key}`)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </Step>

      <Step id="site-texts" number={3} title={t("texts.title")} help={t("texts.help")}>
        <Field label={t("texts.heroTitle")} name="heroTitle" id="hero-title" maxLength={80} defaultValue={initial.content.heroTitle} hint={t("texts.heroTitleHint")} error={fe.heroTitle} />
        <Field label={t("texts.heroSubtitle")} name="heroSubtitle" id="hero-subtitle" maxLength={200} defaultValue={initial.content.heroSubtitle} error={fe.heroSubtitle} />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="about" className="text-sm font-medium">{t("texts.about")}</label>
          <textarea id="about" name="about" rows={5} maxLength={1000} defaultValue={initial.content.about} className="glass-input rounded-control px-3 py-2 text-base" />
          {fe.about ? <p className="text-[13px] text-danger">{fe.about}</p> : null}
        </div>
      </Step>

      <Step id="site-contact" number={4} title={t("contact.title")} help={t("contact.help")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("contact.whatsapp")} name="contactWhatsapp" id="contact-whatsapp" inputMode="tel" autoComplete="off" defaultValue={initial.content.contact.whatsapp} hint={t("contact.whatsappHint")} error={fe.contactWhatsapp} />
          <Field label={t("contact.email")} name="contactEmail" id="contact-email" type="email" autoComplete="off" defaultValue={initial.content.contact.email} error={fe.contactEmail} />
          <Field label={t("contact.address")} name="contactAddress" id="contact-address" maxLength={200} defaultValue={initial.content.contact.address} error={fe.contactAddress} />
          <Field label={t("contact.instagram")} name="contactInstagram" id="contact-instagram" maxLength={60} defaultValue={initial.content.contact.instagram} error={fe.contactInstagram} />
        </div>
      </Step>

      <Step id="site-sections" number={5} title={t("sections.title")} help={t("sections.hint")}>
        <SectionsEditor initial={initial.content.sections} />
        {fe.sections ? <p className="text-base text-danger">{fe.sections}</p> : null}
      </Step>

      <Step id="site-address" number={6} title={t("address.title")} help={t("address.help")}>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="subdomain" className="text-base font-medium">{t("address.label")}</label>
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
              className={`${inputClass} min-w-48 flex-1 aria-[invalid=true]:border-danger`}
            />
            <span className="text-base text-muted">.{rootDomain}</span>
          </div>
          <p className="text-sm text-muted">{t("address.hint")}</p>
          {fe.subdomain ? <p id="subdomain-error" className="text-base text-danger">{fe.subdomain}</p> : null}
        </div>
        <label className="glass-soft flex min-h-14 cursor-pointer items-center gap-4 rounded-control px-4 py-3 text-base">
          <input type="checkbox" name="published" defaultChecked={initial.published} className="size-6" />
          <span className="flex flex-col"><span className="font-medium">{t("address.published")}</span><span className="text-sm text-muted">{t("address.publishedHint")}</span></span>
        </label>
      </Step>

      <div className="glass sticky bottom-3 z-20 flex justify-center rounded-panel p-3">
        <Button type="submit" disabled={pending} className="min-h-12 w-full max-w-md text-base">{pending ? t("saving") : t("submit")}</Button>
      </div>
    </form>
  );
}
