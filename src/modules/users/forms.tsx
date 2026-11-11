"use client";

import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { inviteUser, setMemberAccess } from "./actions";
import type { AccessState, InviteState } from "./schemas";

type Option = { id: string; name: string };

export function InviteForm({ roles, properties }: { roles: Option[]; properties: Option[] }) {
  const t = useTranslations("users.invite");
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteUser, {});
  const [all, setAll] = useState(true);

  if (state.link) {
    return (
      <div className="flex max-w-xl flex-col gap-3 rounded-panel bg-accent-tint p-5">
        <h3 className="font-semibold">{t("linkTitle")}</h3>
        <p className="text-[15px]">{t("linkIntro")}</p>
        <input readOnly value={state.link} aria-label={t("linkTitle")} onFocus={(e) => e.currentTarget.select()}
          className="min-h-11 rounded-control border border-line bg-background px-3 font-mono text-[13px]" />
        <p className="text-[13px] text-muted">{t("expires")}</p>
      </div>
    );
  }

  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      <Field label={t("email")} name="email" type="email" autoComplete="off" required error={state.fieldErrors?.email} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="roleId" className="text-sm font-medium">{t("role")}</label>
        <select id="roleId" name="roleId" required defaultValue="" className="min-h-11 rounded-control border border-line bg-background px-3 text-[15px]">
          <option value="" disabled>—</option>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        {state.fieldErrors?.roleId ? <p className="text-[13px] text-danger">{state.fieldErrors.roleId}</p> : null}
      </div>
      <label className="flex min-h-11 items-center gap-3 text-[15px]">
        <input type="checkbox" name="allProperties" checked={all} onChange={(e) => setAll(e.target.checked)} className="size-5 accent-[var(--accent)]" />
        {t("allProperties")}
      </label>
      {!all && properties.length ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="pb-1 text-sm font-medium">{t("properties")}</legend>
          {properties.map((p) => (
            <label key={p.id} className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="checkbox" name="propertyIds" value={p.id} className="size-5 accent-[var(--accent)]" />
              {p.name}
            </label>
          ))}
          {state.fieldErrors?.propertyIds ? <p className="text-[13px] text-danger">{state.fieldErrors.propertyIds}</p> : null}
        </fieldset>
      ) : null}
      <Button type="submit" disabled={pending} className="self-start">{t("submit")}</Button>
    </form>
  );
}

export function AccessForm({
  membershipId, properties, selected, allProperties,
}: { membershipId: string; properties: Option[]; selected: string[]; allProperties: boolean }) {
  const t = useTranslations("users");
  const [state, action, pending] = useActionState<AccessState, FormData>(setMemberAccess, {});
  const [all, setAll] = useState(allProperties);
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4">
      <input type="hidden" name="membershipId" value={membershipId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.saved ? <Alert tone="success">{t("access.saved")}</Alert> : null}
      <label className="flex min-h-11 items-center gap-3 text-[15px]">
        <input type="checkbox" name="allProperties" checked={all} onChange={(e) => setAll(e.target.checked)} className="size-5 accent-[var(--accent)]" />
        {t("access.all")}
      </label>
      {!all ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">{t("invite.properties")}</legend>
          {properties.map((p) => (
            <label key={p.id} className="flex min-h-11 items-center gap-3 text-[15px]">
              <input type="checkbox" name="propertyIds" value={p.id} defaultChecked={selected.includes(p.id)} className="size-5 accent-[var(--accent)]" />
              {p.name}
            </label>
          ))}
        </fieldset>
      ) : null}
      <Button type="submit" disabled={pending} className="self-start">{t("access.save")}</Button>
    </form>
  );
}
