"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { createPaymentLink, recordPayment, reversePayment } from "./actions";
import { METHODS, type FormState } from "./schemas";

export function RecordPaymentForm({ bookingId, suggested }: { bookingId: string; suggested: string }) {
  const t = useTranslations("payments.form");
  const tm = useTranslations("payments.methods");
  const [state, action, pending] = useActionState<FormState, FormData>(recordPayment, {});
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="bookingId" value={bookingId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.done ? <Alert tone="success">{t("saved")}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("amount")} name="amount" id="payment-amount" inputMode="decimal" autoComplete="off" required placeholder={suggested} error={fe.amount} />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="payment-method" className="text-sm font-medium">{t("method")}</label>
          <select id="payment-method" name="method" defaultValue="cash" className="min-h-11 glass-input rounded-control px-3 text-[15px]">
            {METHODS.map((m) => <option key={m} value={m}>{tm(m)}</option>)}
          </select>
        </div>
      </div>
      <Field label={t("reference")} name="reference" id="payment-reference" maxLength={200} hint={t("referenceHint")} error={fe.reference} />
      <div><Button type="submit" disabled={pending}>{t("submit")}</Button></div>
    </form>
  );
}

export function ReverseForm({ id }: { id: string }) {
  const t = useTranslations("payments.reverse");
  const [state, action, pending] = useActionState<FormState, FormData>(reversePayment, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <label htmlFor={`reverse-${id}`} className="text-[13px] text-muted">{t("reason")}</label>
        <input id={`reverse-${id}`} name="reference" maxLength={200} className="min-h-11 glass-input rounded-control px-3 text-[14px]" />
      </div>
      <Button type="submit" variant="secondary" className="text-danger" disabled={pending}>{t("submit")}</Button>
      {state.error ? <p role="alert" className="basis-full text-[13px] text-danger">{state.error}</p> : null}
    </form>
  );
}

export function PaymentLinkForm({ bookingId, suggested }: { bookingId: string; suggested: string }) {
  const t = useTranslations("payments.link");
  const [state, action, pending] = useActionState<FormState, FormData>(createPaymentLink, {});
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
      <input type="hidden" name="bookingId" value={bookingId} />
      <div className="min-w-40 flex-1">
        <Field label={t("amount")} name="amount" id="link-amount" inputMode="decimal" autoComplete="off" required placeholder={suggested} error={fe.amount} />
      </div>
      <Button type="submit" disabled={pending}>{t("submit")}</Button>
      {state.error ? <div className="basis-full"><Alert>{state.error}</Alert></div> : null}
    </form>
  );
}
