"use client";

import Link from "next/link";
import { useActionState, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClass } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { addSeason, addUnit, createBlock, createUnitType, saveBaseRate, setQuota, updateUnitType } from "./actions";
import { AMENITIES, type FormState } from "./schemas";

const selectClass = "min-h-11 glass-input rounded-control px-3 text-[15px]";

function Status({ state, saved }: { state: FormState; saved: string }) {
  if (state.error) return <Alert>{state.error}</Alert>;
  if (state.done) return <Alert tone="success">{saved}</Alert>;
  return null;
}

function Amenities({ selected }: { selected?: readonly string[] }) {
  const t = useTranslations("accommodations.amenities");
  const label = useTranslations("accommodations.form");
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-1 text-sm font-medium">{label("amenities")}</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {AMENITIES.map((key) => (
          <label key={key} className="glass-soft flex min-h-11 cursor-pointer items-center gap-2 rounded-control px-3 text-[14px]">
            <input type="checkbox" name="amenities" value={key} defaultChecked={selected?.includes(key)} className="size-4 accent-accent" />
            {t(key)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function TextArea({ name, label, defaultValue }: { name: string; label: string; defaultValue?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={name} className="text-sm font-medium">{label}</label>
      <textarea id={name} name={name} rows={3} maxLength={2000} defaultValue={defaultValue} className="glass-input rounded-control px-3 py-2 text-[15px]" />
    </div>
  );
}

export type PropertyOption = { id: string; name: string };

export function NewUnitTypeForm({ propertyId, canSetRates }: { propertyId: string; canSetRates: boolean }) {
  const t = useTranslations("accommodations.form");
  const [state, action, pending] = useActionState<FormState, FormData>(createUnitType, {});
  const [kind, setKind] = useState("individual");
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="glass flex max-w-2xl flex-col gap-5 rounded-panel p-6" noValidate>
      <input type="hidden" name="propertyId" value={propertyId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      <Field label={t("name")} name="name" required maxLength={80} hint={t("nameHint")} error={fe.name} />
      <fieldset className="flex flex-col gap-2">
        <legend className="pb-1 text-sm font-medium">{t("kind")}</legend>
        {(["individual", "pooled"] as const).map((k) => (
          <label key={k} className="glass-soft flex cursor-pointer items-start gap-3 rounded-control p-3">
            <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} className="mt-1 size-4 accent-accent" />
            <span className="flex flex-col"><span className="font-medium">{t(`kinds.${k}`)}</span><span className="text-[13px] text-muted">{t(`kindsHint.${k}`)}</span></span>
          </label>
        ))}
      </fieldset>
      {kind === "pooled" ? <Field label={t("quota")} name="quota" type="number" min={0} max={500} defaultValue={1} hint={t("quotaHint")} error={fe.quota} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("maxGuests")} name="maxGuests" type="number" min={1} max={50} defaultValue={2} error={fe.maxGuests} />
        <Field label={t("bedrooms")} name="bedrooms" type="number" min={0} max={50} defaultValue={1} error={fe.bedrooms} />
      </div>
      <TextArea name="description" label={t("description")} />
      <Amenities />
      {canSetRates ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("basePrice")} name="basePrice" inputMode="decimal" placeholder="85.000" hint={t("basePriceHint")} error={fe.basePrice} />
          <Field label={t("minNights")} name="minNights" type="number" min={1} max={365} defaultValue={1} error={fe.minNights} />
        </div>
      ) : null}
      <div className="flex gap-3">
        <Button type="submit" disabled={pending}>{t("submit")}</Button>
        <Link href="/alojamientos" className={buttonClass("secondary")}>{t("cancel")}</Link>
      </div>
    </form>
  );
}

export type TypeValues = { id: string; name: string; description: string; maxGuests: number; bedrooms: number; amenities: string[]; status: "active" | "inactive" };

export function EditUnitTypeForm({ values }: { values: TypeValues }) {
  const t = useTranslations("accommodations.form");
  const [state, action, pending] = useActionState<FormState, FormData>(updateUnitType, {});
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex max-w-2xl flex-col gap-5" noValidate>
      <input type="hidden" name="unitTypeId" value={values.id} />
      <Status state={state} saved={t("saved")} />
      <Field label={t("name")} name="name" required maxLength={80} defaultValue={values.name} error={fe.name} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("maxGuests")} name="maxGuests" type="number" min={1} max={50} defaultValue={values.maxGuests} error={fe.maxGuests} />
        <Field label={t("bedrooms")} name="bedrooms" type="number" min={0} max={50} defaultValue={values.bedrooms} error={fe.bedrooms} />
      </div>
      <TextArea name="description" label={t("description")} defaultValue={values.description} />
      <Amenities selected={values.amenities} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="status" className="text-sm font-medium">{t("status")}</label>
        <select id="status" name="status" defaultValue={values.status} className={selectClass}>
          <option value="active">{t("statusActive")}</option>
          <option value="inactive">{t("statusInactive")}</option>
        </select>
      </div>
      <div><Button type="submit" disabled={pending}>{t("save")}</Button></div>
    </form>
  );
}

export function AddUnitForm({ unitTypeId }: { unitTypeId: string }) {
  const t = useTranslations("accommodations.units");
  const [state, action, pending] = useActionState<FormState, FormData>(addUnit, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
      <input type="hidden" name="unitTypeId" value={unitTypeId} />
      <div className="min-w-48 flex-1"><Field label={t("name")} name="name" id="unit-name" maxLength={80} hint={t("nameHint")} error={state.fieldErrors?.name} /></div>
      <Button type="submit" disabled={pending}>{t("add")}</Button>
      {state.error ? <div className="w-full"><Alert>{state.error}</Alert></div> : null}
    </form>
  );
}

export function QuotaForm({ unitTypeId, quota }: { unitTypeId: string; quota: number }) {
  const t = useTranslations("accommodations.units");
  const [state, action, pending] = useActionState<FormState, FormData>(setQuota, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
      <input type="hidden" name="unitTypeId" value={unitTypeId} />
      <div className="w-40"><Field label={t("quota")} name="quota" type="number" min={0} max={500} defaultValue={quota} hint={t("quotaHint")} error={state.fieldErrors?.quota} /></div>
      <Button type="submit" variant="secondary" disabled={pending}>{t("saveQuota")}</Button>
      <Status state={state} saved={t("quotaSaved")} />
    </form>
  );
}

export function BaseRateForm({ unitTypeId, price, minNights }: { unitTypeId: string; price: string; minNights: number }) {
  const t = useTranslations("accommodations.rates");
  const [state, action, pending] = useActionState<FormState, FormData>(saveBaseRate, {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
      <input type="hidden" name="unitTypeId" value={unitTypeId} />
      <div className="w-44"><Field label={t("pricePerNight")} name="price" id="base-price" inputMode="decimal" defaultValue={price} error={state.fieldErrors?.price} /></div>
      <div className="w-36"><Field label={t("minNights")} name="minNights" id="base-minNights" type="number" min={1} max={365} defaultValue={minNights} error={state.fieldErrors?.minNights} /></div>
      <Button type="submit" variant="secondary" disabled={pending}>{t("saveBase")}</Button>
      <Status state={state} saved={t("saved")} />
    </form>
  );
}

export function SeasonForm({ unitTypeId }: { unitTypeId: string }) {
  const t = useTranslations("accommodations.rates");
  const [state, action, pending] = useActionState<FormState, FormData>(addSeason, {});
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="unitTypeId" value={unitTypeId} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.done ? <Alert tone="success">{t("seasonAdded")}</Alert> : null}
      <Field label={t("seasonName")} name="name" id="season-name" required maxLength={80} hint={t("seasonNameHint")} error={fe.name} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("from")} name="from" type="date" required error={fe.from} />
        <Field label={t("to")} name="to" type="date" required hint={t("toHint")} error={fe.to} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("pricePerNight")} name="price" inputMode="decimal" required error={fe.price} />
        <Field label={t("minNights")} name="minNights" type="number" min={1} max={365} defaultValue={1} error={fe.minNights} />
      </div>
      <div><Button type="submit" disabled={pending}>{t("addSeason")}</Button></div>
    </form>
  );
}

export type BlockTarget = { value: string; label: string; pooled: boolean };

export function BlockForm({ targets, defaultFrom }: { targets: BlockTarget[]; defaultFrom: string }) {
  const t = useTranslations("calendar.block");
  const [state, action, pending] = useActionState<FormState, FormData>(createBlock, {});
  const [target, setTarget] = useState(targets[0]?.value ?? "");
  const pooled = targets.find((x) => x.value === target)?.pooled ?? false;
  const fe = state.fieldErrors ?? {};
  const row = (children: ReactNode) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
  return (
    <form action={action} onReset={() => setTarget(targets[0]?.value ?? "")} className="flex flex-col gap-4" noValidate>
      {state.error ? <Alert>{state.error}</Alert> : null}
      {state.done ? <Alert tone="success">{t("created")}</Alert> : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="target" className="text-sm font-medium">{t("target")}</label>
        <select id="target" name="target" defaultValue={targets[0]?.value} onChange={(e) => setTarget(e.target.value)} className={selectClass}>
          {targets.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
      </div>
      {pooled ? <Field label={t("quantity")} name="quantity" type="number" min={1} max={500} defaultValue={1} hint={t("quantityHint")} error={fe.quantity} /> : null}
      {row(<>
        <Field label={t("from")} name="from" type="date" required defaultValue={defaultFrom} error={fe.from} />
        <Field label={t("to")} name="to" type="date" required defaultValue={defaultFrom} hint={t("toHint")} error={fe.to} />
      </>)}
      <Field label={t("reason")} name="reason" maxLength={200} hint={t("reasonHint")} error={fe.reason} />
      <div><Button type="submit" disabled={pending || !targets.length}>{t("submit")}</Button></div>
    </form>
  );
}
