"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClass } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { createOrganization, inviteOwner, recordPayment, saveOrganizationNotes } from "./actions";
import type { InviteOwnerState, NotesFormState, OrgFormState, PaymentFormState } from "./schemas";

export function NewOrganizationForm({ plans }: { plans: { code: string; name: string }[] }) {
  const t = useTranslations("platform.organizations.form");
  const [state, action, pending] = useActionState<OrgFormState, FormData>(createOrganization, {});
  return (
    <form action={action} className="flex max-w-md flex-col gap-4" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      <Field label={t("name")} name="name" required maxLength={120} error={state.fieldErrors?.name} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="planCode" className="text-sm font-medium">{t("plan")}</label>
        <select id="planCode" name="planCode" required defaultValue={plans[0]?.code} className="min-h-11 glass-input rounded-control px-3 text-[15px]">
          {plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
        </select>
        {state.fieldErrors?.planCode ? <p className="text-[13px] text-danger">{state.fieldErrors.planCode}</p> : null}
      </div>
      <Field label={t("contactName")} name="contactName" maxLength={120} error={state.fieldErrors?.contactName} />
      <Field label={t("contactEmail")} name="contactEmail" type="email" error={state.fieldErrors?.contactEmail} />
      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>{t("submit")}</Button>
        <Link href="/organizaciones" className={buttonClass("secondary")}>{t("cancel")}</Link>
      </div>
    </form>
  );
}

export function InviteOwnerForm({ organizationId }: { organizationId: string }) {
  const t = useTranslations("platform.organizations.detail");
  const [state, action, pending] = useActionState<InviteOwnerState, FormData>(inviteOwner, {});
  if (state.link) {
    return (
      <div className="flex max-w-xl flex-col gap-3 glass rounded-panel p-5">
        <h3 className="font-semibold">{t("linkTitle")}</h3>
        <p className="text-[15px]">{t("linkIntro")}</p>
        <input readOnly value={state.link} aria-label={t("linkTitle")} onFocus={(e) => e.currentTarget.select()}
          className="min-h-11 glass-input rounded-control px-3 font-mono text-[13px]" />
      </div>
    );
  }
  return (
    <form action={action} className="flex max-w-md flex-col gap-4" noValidate>
      <input type="hidden" name="organizationId" value={organizationId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      <Field label={t("inviteEmail")} name="email" type="email" autoComplete="off" required error={state.fieldErrors?.email} />
      <Button type="submit" disabled={pending} className="self-start">{t("inviteSubmit")}</Button>
    </form>
  );
}

export function RecordPaymentForm({ organizationId, defaultAmount, today }: { organizationId: string; defaultAmount: string; today: string }) {
  const t = useTranslations("platform.organizations.detail.payments");
  const [state, action, pending] = useActionState<PaymentFormState, FormData>(recordPayment, {});
  return (
    <form action={action} className="flex max-w-md flex-col gap-4" noValidate>
      <input type="hidden" name="organizationId" value={organizationId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      <Field label={t("amount")} name="amount" inputMode="numeric" defaultValue={defaultAmount} hint={t("amountHint")} required error={state.fieldErrors?.amount} />
      <Field label={t("paidAt")} name="paidAt" type="date" defaultValue={today} max={today} required error={state.fieldErrors?.paidAt} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="method" className="text-sm font-medium">{t("method")}</label>
        <select id="method" name="method" defaultValue="transfer" className="min-h-11 glass-input rounded-control px-3 text-[15px]">
          {(["transfer", "cash", "mercadopago", "other"] as const).map((m) => <option key={m} value={m}>{t(`methods.${m}`)}</option>)}
        </select>
        {state.fieldErrors?.method ? <p className="text-[13px] text-danger">{state.fieldErrors.method}</p> : null}
      </div>
      <Button type="submit" disabled={pending} className="self-start">{t("submit")}</Button>
    </form>
  );
}

export function OrganizationNotesForm({ organizationId, notes }: { organizationId: string; notes: string }) {
  const t = useTranslations("platform.organizations.detail.notes");
  const [state, action, pending] = useActionState<NotesFormState, FormData>(saveOrganizationNotes, {});
  return (
    <form action={action} className="flex max-w-xl flex-col gap-3" noValidate>
      <input type="hidden" name="organizationId" value={organizationId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.saved ? <Alert tone="success">{t("saved")}</Alert> : null}
      <label htmlFor="notes" className="sr-only">{t("title")}</label>
      <textarea id="notes" name="notes" rows={5} maxLength={2000} defaultValue={notes} placeholder={t("placeholder")}
        className="glass-input rounded-control px-3 py-2.5 text-[15px]" />
      <Button type="submit" variant="secondary" disabled={pending} className="self-start">{t("save")}</Button>
    </form>
  );
}
