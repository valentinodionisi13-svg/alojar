"use client";

import { useActionState, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { createGuestBooking } from "./booking-actions";
import type { BookingState } from "./booking-schemas";
import { TurnstileWidget } from "@/components/turnstile-widget";
import { brand } from "@/config/brand";

type Props = {
  unitTypeId: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  methods: ("mercadopago" | "transfer")[];
  dueNow: string;
};

const primary = "inline-flex min-h-14 w-full cursor-pointer items-center justify-center bg-(--main) px-6 text-lg font-semibold [border-radius:var(--radius)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-(--ink) disabled:opacity-60";

/** Address of the guest panel, where the booking can be opened. */
function accountBase(): string {
  return `${brand.rootDomain.endsWith("localhost") ? "http" : "https"}://${brand.hosts.account}`;
}

function CopyAlias({ alias }: { alias: string }) {
  const t = useTranslations("publicSite.booking");
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(alias);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
      className="min-h-12 cursor-pointer border border-(--ink) px-5 text-lg font-semibold [border-radius:var(--radius)]"
    >
      {copied ? t("copied") : t("copy")}
    </button>
  );
}

function Done({ result }: { result: NonNullable<BookingState["result"]> }) {
  const t = useTranslations("publicSite.booking");
  const checkoutUrl = result.checkoutUrl;
  // The guest goes straight to Mercado Pago; the button below is for when the browser does not follow.
  useEffect(() => {
    if (checkoutUrl) window.location.assign(checkoutUrl);
  }, [checkoutUrl]);
  return (
    <section aria-labelledby="listo" className="flex flex-col gap-6 bg-(--surface) p-6 [border:var(--line)] [border-radius:var(--radius)]">
      <div className="flex flex-col gap-2">
        <h2 id="listo" className="font-(--heading) text-3xl [font-weight:var(--heading-weight)] [text-transform:var(--heading-transform)]">{t("doneTitle")}</h2>
        <p className="text-xl">{t("code", { code: result.code })}</p>
      </div>
      {checkoutUrl ? (
        <>
          <p className="text-xl">{t("redirecting", { amount: result.dueNow })}</p>
          <a href={checkoutUrl} style={{ color: "var(--on-main)" }} className={`${primary} no-underline`}>{t("goToPay")}</a>
          <p className="text-lg">{t("deadline", { when: result.deadline })}</p>
        </>
      ) : null}
      {result.transfer ? (
        <>
          <p className="text-xl">{t("transferIntro", { amount: result.dueNow })}</p>
          <div className="flex flex-col gap-3 bg-(--bg) p-4 [border:var(--line)] [border-radius:var(--radius)]">
            <p className="text-base text-(--muted)">{t("alias")}</p>
            <p className="text-2xl font-bold break-all">{result.transfer.alias}</p>
            <div><CopyAlias alias={result.transfer.alias} /></div>
          </div>
          <p className="text-lg">{t("deadline", { when: result.deadline })}</p>
          <a href={result.transfer.whatsappHref} style={{ color: "var(--on-main)" }} className={`${primary} no-underline`}>{t("sendReceipt")}</a>
          <p className="text-base text-(--muted)">{t("saveCode")}</p>
        </>
      ) : null}
      <a href={`${accountBase()}/reservas/${result.bookingId}`} className="min-h-11 text-lg underline">{t("accountLink")}</a>
    </section>
  );
}

/** How the signed-in guest wants to pay. Their details come from their account, never from this form. */
export function BookingForm({ unitTypeId, checkIn, checkOut, guests, methods, dueNow }: Props) {
  const t = useTranslations("publicSite.booking");
  const [state, action, pending] = useActionState<BookingState, FormData>(createGuestBooking, {});
  const fe = state.fieldErrors ?? {};
  if (state.result) return <Done result={state.result} />;

  return (
    <form action={action} className="flex flex-col gap-6" noValidate>
      <input type="hidden" name="tipo" value={unitTypeId} />
      <input type="hidden" name="llegada" value={checkIn} />
      <input type="hidden" name="salida" value={checkOut} />
      <input type="hidden" name="personas" value={guests} />
      {state.error ? <p role="alert" className="bg-red-50 p-4 text-lg font-semibold text-red-900 [border:2px_solid_#991b1b] [border-radius:var(--radius)]">{state.error}</p> : null}

      <fieldset className="flex flex-col gap-3">
        <legend className="text-lg font-semibold">{t("method")}</legend>
        {methods.map((m, i) => (
          <label key={m} className="flex min-h-16 cursor-pointer items-start gap-4 bg-(--surface) p-4 [border:var(--line)] [border-radius:var(--radius)] has-[:checked]:outline-3 has-[:checked]:outline-(--main)">
            <input type="radio" name="method" value={m} defaultChecked={i === 0} className="mt-1.5 size-6 accent-(--main)" />
            <span className="flex flex-col">
              <span className="text-lg font-semibold">{t(`methods.${m}`)}</span>
              <span className="text-base text-(--muted)">{t(`methodsHint.${m}`)}</span>
            </span>
          </label>
        ))}
        {fe.method ? <p className="text-base font-semibold text-red-800">{fe.method}</p> : null}
      </fieldset>

      <TurnstileWidget resetKey={state} />
      <p className="text-xl font-semibold">{t("payNow", { amount: dueNow })}</p>
      <button type="submit" disabled={pending} style={{ color: "var(--on-main)" }} className={primary}>{pending ? t("sending") : t("submit")}</button>
    </form>
  );
}
