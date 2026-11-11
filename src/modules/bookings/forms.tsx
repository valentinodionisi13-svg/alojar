"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { cancelBooking, createBooking, setBookingStatus } from "./actions";
import type { FormState } from "./schemas";

const selectClass = "min-h-11 glass-input rounded-control px-3 text-[15px]";

export type UnitOption = { id: string; name: string };

/** Second step of a new booking: the stay is fixed (hidden fields), the guest is typed here. */
export function BookingForm({
  stay,
  freeUnits,
  maxGuests,
}: {
  stay: { unitTypeId: string; from: string; to: string; guests: number };
  freeUnits: UnitOption[] | null;
  maxGuests: number;
}) {
  const t = useTranslations("bookings.form");
  const [state, action, pending] = useActionState<FormState, FormData>(createBooking, {});
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="unitTypeId" value={stay.unitTypeId} />
      <input type="hidden" name="from" value={stay.from} />
      <input type="hidden" name="to" value={stay.to} />
      <input type="hidden" name="guests" value={stay.guests} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      {Object.keys(fe).length && !state.error ? <Alert>{t("fixErrors")}</Alert> : null}
      <Field label={t("guestName")} name="name" id="guest-name" required maxLength={120} autoComplete="off" error={fe.name} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("phone")} name="phone" id="guest-phone" type="tel" required maxLength={40} autoComplete="off" error={fe.phone} />
        <Field label={t("email")} name="email" id="guest-email" type="email" maxLength={200} autoComplete="off" hint={t("emailHint")} error={fe.email} />
      </div>
      {freeUnits && freeUnits.length > 1 ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="booking-unit" className="text-sm font-medium">{t("unit")}</label>
          <select id="booking-unit" name="unitId" defaultValue="" className={selectClass}>
            <option value="">{t("anyUnit")}</option>
            {freeUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="booking-notes" className="text-sm font-medium">{t("notes")}</label>
        <textarea id="booking-notes" name="notes" rows={3} maxLength={1000} className="glass-input rounded-control px-3 py-2 text-[15px]" />
        <p className="text-[13px] text-muted">{t("notesHint")}</p>
      </div>
      <Field label={t("total")} name="total" id="booking-total" inputMode="decimal" autoComplete="off" hint={t("totalHint")} error={fe.total} />
      <p className="text-[13px] text-muted">{t("maxGuests", { count: maxGuests })}</p>
      <div><Button type="submit" disabled={pending}>{t("submit")}</Button></div>
    </form>
  );
}

function StatusButton({ id, status, label }: { id: string; status: "checked_in" | "checked_out"; label: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(setBookingStatus, {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      <div><Button type="submit" disabled={pending}>{label}</Button></div>
    </form>
  );
}

export function CheckInButton({ id }: { id: string }) {
  const t = useTranslations("bookings.detail");
  return <StatusButton id={id} status="checked_in" label={t("checkIn")} />;
}

export function CheckOutButton({ id }: { id: string }) {
  const t = useTranslations("bookings.detail");
  return <StatusButton id={id} status="checked_out" label={t("checkOut")} />;
}

export function CancelForm({ id }: { id: string }) {
  const t = useTranslations("bookings.cancel");
  const [state, action, pending] = useActionState<FormState, FormData>(cancelBooking, {});
  const fe = state.fieldErrors ?? {};
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <input type="hidden" name="id" value={id} />
      {state.error ? <Alert>{state.error}</Alert> : null}
      <Field label={t("reason")} name="reason" id="cancel-reason" maxLength={200} hint={t("reasonHint")} error={fe.reason} />
      <div><Button type="submit" variant="secondary" className="text-danger" disabled={pending}>{t("submit")}</Button></div>
    </form>
  );
}
