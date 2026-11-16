"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { lookupBooking } from "./lookup-actions";
import type { LookupState } from "./lookup-schemas";
import { TurnstileWidget } from "@/components/turnstile-widget";

const input = "min-h-12 w-full border border-black/25 bg-white px-3 text-lg text-neutral-900 [border-radius:calc(var(--radius)/2)] aria-[invalid=true]:border-red-700";

export function LookupForm() {
  const t = useTranslations("publicSite.lookup");
  const [state, action, pending] = useActionState<LookupState, FormData>(lookupBooking, {});
  const r = state.result;
  return (
    <div className="flex flex-col gap-8">
      <form action={action} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="code" className="text-lg font-semibold">{t("code")}</label>
          <input id="code" name="code" defaultValue={state.values?.code} required maxLength={6} autoCapitalize="characters" autoComplete="off" aria-invalid={Boolean(state.fieldErrors?.code)} className={`${input} uppercase tracking-widest`} />
          {state.fieldErrors?.code ? <p className="text-base font-semibold text-red-800">{state.fieldErrors.code}</p> : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="phone" className="text-lg font-semibold">{t("phone")}</label>
          <input id="phone" name="phone" defaultValue={state.values?.phone} required inputMode="numeric" maxLength={4} autoComplete="off" aria-invalid={Boolean(state.fieldErrors?.phone)} className={input} />
          <p className="text-base text-(--muted)">{t("phoneHint")}</p>
          {state.fieldErrors?.phone ? <p className="text-base font-semibold text-red-800">{state.fieldErrors.phone}</p> : null}
        </div>
        <TurnstileWidget resetKey={state} />
        {state.error ? <p role="alert" className="text-lg font-semibold text-red-800">{state.error}</p> : null}
        <button type="submit" disabled={pending} style={{ color: "var(--on-main)" }} className="inline-flex min-h-14 w-full cursor-pointer items-center justify-center bg-(--main) px-6 text-lg font-semibold [border-radius:var(--radius)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-(--ink) disabled:opacity-60">
          {pending ? t("searching") : t("search")}
        </button>
      </form>

      {r ? (
        <section aria-live="polite" aria-labelledby="estado" className="flex flex-col gap-4 bg-(--surface) p-6 [border:var(--line)] [border-radius:var(--radius)]">
          <h2 id="estado" className="text-2xl font-bold">{t(`status.${r.status}`)}</h2>
          <p className="text-lg">{t(`statusHelp.${r.status}`)}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-lg">
            <dt className="text-(--muted)">{t("fields.code")}</dt><dd className="font-semibold">{r.code}</dd>
            <dt className="text-(--muted)">{t("fields.property")}</dt><dd className="font-semibold">{r.propertyName}</dd>
            <dt className="text-(--muted)">{t("fields.unit")}</dt><dd className="font-semibold">{r.unitTypeName}</dd>
            <dt className="text-(--muted)">{t("fields.dates")}</dt><dd className="font-semibold">{r.checkIn} → {r.checkOut}</dd>
            <dt className="text-(--muted)">{t("fields.guests")}</dt><dd className="font-semibold">{r.guests}</dd>
            <dt className="text-(--muted)">{t("fields.total")}</dt><dd className="font-semibold">{r.total}</dd>
            <dt className="text-(--muted)">{t("fields.paid")}</dt><dd className="font-semibold">{r.paid}</dd>
          </dl>
          {r.deadline ? <p className="text-lg font-semibold">{t("holdUntil", { deadline: r.deadline })}</p> : null}
        </section>
      ) : null}
    </div>
  );
}
