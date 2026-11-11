"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClass } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { createProperty } from "./actions";
import { CURRENCIES, type PropertyFormState } from "./schemas";

export function NewPropertyForm() {
  const t = useTranslations("properties.form");
  const [state, action, pending] = useActionState<PropertyFormState, FormData>(createProperty, {});
  return (
    <form action={action} className="flex max-w-md flex-col gap-4" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      <Field label={t("name")} name="name" required maxLength={120} hint={t("nameHint")} error={state.fieldErrors?.name} />
      {CURRENCIES.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="currency" className="text-sm font-medium">{t("currency")}</label>
          <select id="currency" name="currency" defaultValue={CURRENCIES[0]} className="min-h-11 rounded-control border border-line bg-background px-3 text-[15px]">
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {state.fieldErrors?.currency ? <p className="text-[13px] text-danger">{state.fieldErrors.currency}</p> : null}
        </div>
      ) : (
        <input type="hidden" name="currency" value={CURRENCIES[0]} />
      )}
      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>{t("submit")}</Button>
        <Link href="/propiedades" className={buttonClass("secondary")}>{t("cancel")}</Link>
      </div>
    </form>
  );
}
