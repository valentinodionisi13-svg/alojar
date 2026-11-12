"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { confirmTransferPayment, createPaymentLink, recordPayment, reversePayment, savePaymentSettings } from "./actions";
import { CHARGE_MODES, METHODS, type FormState } from "./schemas";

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

export function ConfirmTransferForm({ bookingId, suggested }: { bookingId: string; suggested: string }) {
  const t = useTranslations("payments.pending");
  const [state, action, pending] = useActionState<FormState, FormData>(confirmTransferPayment, {});
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="bookingId" value={bookingId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.done ? <Alert tone="success">{t("confirmed")}</Alert> : null}
      <Field label={t("amount")} name="amount" id="confirm-amount" inputMode="decimal" autoComplete="off" required defaultValue={suggested} hint={t("amountHint")} error={fe.amount} />
      <Field label={t("reference")} name="reference" id="confirm-reference" maxLength={200} hint={t("referenceHint")} error={fe.reference} />
      <div><Button type="submit" disabled={pending}>{t("confirm")}</Button></div>
    </form>
  );
}

export type PaymentSettingsValues = {
  acceptMercadoPago: boolean;
  acceptTransfer: boolean;
  alias: string;
  whatsapp: string;
  chargeMode: (typeof CHARGE_MODES)[number];
  holdHours: number;
};

export function PaymentSettingsForm({ initial }: { initial: PaymentSettingsValues }) {
  const t = useTranslations("payments.settings");
  const [state, action, pending] = useActionState<FormState, FormData>(savePaymentSettings, {});
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.done ? <Alert tone="success">{t("saved")}</Alert> : null}

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-medium">{t("ways")}</legend>
        <label className="flex min-h-11 items-center gap-3 text-[15px]">
          <input type="checkbox" name="acceptMercadoPago" defaultChecked={initial.acceptMercadoPago} className="size-5" />
          {t("mercadopago")}
        </label>
        <label className="flex min-h-11 items-center gap-3 text-[15px]">
          <input type="checkbox" name="acceptTransfer" defaultChecked={initial.acceptTransfer} className="size-5" />
          {t("transfer")}
        </label>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("alias")} name="alias" id="settings-alias" autoComplete="off" defaultValue={initial.alias} maxLength={40} hint={t("aliasHint")} error={fe.alias} />
        <Field label={t("whatsapp")} name="whatsapp" id="settings-whatsapp" inputMode="tel" autoComplete="off" defaultValue={initial.whatsapp} hint={t("whatsappHint")} error={fe.whatsapp} />
      </div>

      <fieldset className="flex flex-col gap-3">
        <legend className="text-sm font-medium">{t("charge")}</legend>
        {CHARGE_MODES.map((mode) => (
          <label key={mode} className="flex min-h-11 items-center gap-3 text-[15px]">
            <input type="radio" name="chargeMode" value={mode} defaultChecked={initial.chargeMode === mode} className="size-5" />
            {t(`chargeModes.${mode}`)}
          </label>
        ))}
        {fe.chargeMode ? <p className="text-[13px] text-danger">{fe.chargeMode}</p> : null}
      </fieldset>

      <div className="max-w-xs">
        <Field label={t("holdHours")} name="holdHours" id="settings-hold" type="number" min={1} max={168} defaultValue={initial.holdHours} hint={t("holdHint")} error={fe.holdHours} />
      </div>
      <div><Button type="submit" disabled={pending}>{t("submit")}</Button></div>
    </form>
  );
}
