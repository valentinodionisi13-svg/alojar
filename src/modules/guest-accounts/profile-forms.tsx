"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { changeGuestPassword, updateGuestProfile } from "./actions";
import type { GuestFormState } from "./schemas";

const empty: GuestFormState = {};

export function ProfileForm({ firstName, lastName, phone, email }: { firstName: string; lastName: string; phone: string; email: string }) {
  const t = useTranslations("guest");
  const [state, action, pending] = useActionState(updateGuestProfile, empty);
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex max-w-md flex-col gap-4" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{t("panel.profile.saved")}</Alert> : null}
      <Field label={t("auth.fields.firstName")} name="firstName" defaultValue={firstName} autoComplete="given-name" required maxLength={60} error={fe.firstName} />
      <Field label={t("auth.fields.lastName")} name="lastName" defaultValue={lastName} autoComplete="family-name" required maxLength={60} error={fe.lastName} />
      <Field label={t("auth.fields.phone")} name="phone" type="tel" defaultValue={phone} inputMode="tel" autoComplete="tel" required hint={t("auth.phoneHint")} error={fe.phone} />
      <Field label={t("panel.profile.email")} name="emailShown" value={email} readOnly disabled hint={t("panel.profile.emailNote")} />
      <div><Button type="submit" disabled={pending}>{t("panel.profile.save")}</Button></div>
    </form>
  );
}

export function PasswordForm() {
  const t = useTranslations("guest");
  const [state, action, pending] = useActionState(changeGuestPassword, empty);
  return (
    <form action={action} className="flex max-w-md flex-col gap-4" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.ok ? <Alert tone="success">{t("panel.profile.passwordSaved")}</Alert> : null}
      <Field label={t("panel.profile.newPassword")} name="password" type="password" autoComplete="new-password" required hint={t("auth.passwordHint")} error={state.fieldErrors?.password} />
      <div><Button type="submit" disabled={pending}>{t("panel.profile.changePassword")}</Button></div>
    </form>
  );
}
