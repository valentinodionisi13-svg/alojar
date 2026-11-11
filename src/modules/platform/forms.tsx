"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClass } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { createOrganization, inviteOwner } from "./actions";
import type { InviteOwnerState, OrgFormState } from "./schemas";

export function NewOrganizationForm({ plans }: { plans: { code: string; name: string }[] }) {
  const t = useTranslations("platform.organizations.form");
  const [state, action, pending] = useActionState<OrgFormState, FormData>(createOrganization, {});
  return (
    <form action={action} className="flex max-w-md flex-col gap-4" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      <Field label={t("name")} name="name" required maxLength={120} error={state.fieldErrors?.name} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="planCode" className="text-sm font-medium">{t("plan")}</label>
        <select id="planCode" name="planCode" required defaultValue={plans[0]?.code} className="min-h-11 rounded-control border border-line bg-background px-3 text-[15px]">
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
      <div className="flex max-w-xl flex-col gap-3 rounded-panel bg-accent-tint p-5">
        <h3 className="font-semibold">{t("linkTitle")}</h3>
        <p className="text-[15px]">{t("linkIntro")}</p>
        <input readOnly value={state.link} aria-label={t("linkTitle")} onFocus={(e) => e.currentTarget.select()}
          className="min-h-11 rounded-control border border-line bg-background px-3 font-mono text-[13px]" />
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
