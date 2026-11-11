"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { updateOrganization } from "./actions";
import type { SettingsState } from "./schemas";

type Values = { name: string; contactName: string; contactEmail: string };

export function SettingsForm({ values }: { values: Values }) {
  const t = useTranslations("settings");
  const [state, action, pending] = useActionState<SettingsState, FormData>(updateOrganization, {});
  return (
    <form action={action} className="flex max-w-md flex-col gap-4" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.saved ? <Alert tone="success">{t("saved")}</Alert> : null}
      <Field label={t("name")} name="name" defaultValue={values.name} required maxLength={120} error={state.fieldErrors?.name} />
      <Field label={t("contactName")} name="contactName" defaultValue={values.contactName} maxLength={120} error={state.fieldErrors?.contactName} />
      <Field label={t("contactEmail")} name="contactEmail" type="email" defaultValue={values.contactEmail} error={state.fieldErrors?.contactEmail} />
      <Button type="submit" disabled={pending} className="self-start">{t("save")}</Button>
    </form>
  );
}
