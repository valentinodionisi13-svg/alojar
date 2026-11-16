import { z } from "zod";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const date = z.string().regex(DATE, { error: "invalidDates" }).refine((v) => !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()), { error: "invalidDates" });

/**
 * What a guest sends to book. The organization is never part of it (it comes from the host) and neither are the
 * guest's own details: those come from the signed-in guest account (ADR 0024).
 */
export const guestBookingSchema = z
  .object({
    unitTypeId: z.uuid({ error: "invalidDates" }),
    checkIn: date,
    checkOut: date,
    guests: z.coerce.number({ error: "guestsInvalid" }).int({ error: "guestsInvalid" }).min(1, { error: "guestsInvalid" }).max(30, { error: "guestsInvalid" }),
    method: z.enum(["mercadopago", "transfer"], { error: "methodRequired" }),
  })
  .refine((v) => v.checkOut > v.checkIn, { error: "invalidDates", path: ["checkOut"] });

export type GuestBookingInput = z.infer<typeof guestBookingSchema>;

export type BookingResult = {
  bookingId: string;
  code: string;
  method: "mercadopago" | "transfer";
  propertyName: string;
  unitTypeName: string;
  dueNow: string;
  total: string;
  deadline: string;
  transfer?: { alias: string; whatsappHref: string };
  /** Mercado Pago payment page, when that is how the guest pays. */
  checkoutUrl?: string;
};

export type BookingState = { error?: string; fieldErrors?: Record<string, string>; result?: BookingResult };
