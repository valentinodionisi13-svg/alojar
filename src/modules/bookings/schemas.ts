import { z } from "zod";

export const BOOKING_STATUSES = ["pending_payment", "confirmed", "checked_in", "checked_out", "cancelled"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Tabs of the bookings list, in the order they are shown. */
export const VIEWS = ["pending", "upcoming", "inHouse", "past", "cancelled"] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_STATUS: Record<View, BookingStatus> = {
  pending: "pending_payment",
  upcoming: "confirmed",
  inHouse: "checked_in",
  past: "checked_out",
  cancelled: "cancelled",
};

export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "dateInvalid" }).refine(
  (value) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
  },
  { error: "dateInvalid" },
);

const number = (min: number, max: number, error: string) =>
  z.coerce.number({ error }).int({ error }).min(min, { error }).max(max, { error });

/** What the person asks first: which type, which dates, how many people. */
export const stayQuerySchema = z
  .object({
    unitTypeId: z.uuid(),
    from: isoDate,
    to: isoDate,
    guests: number(1, 50, "guestsInvalid"),
  })
  .refine((v) => v.to > v.from, { path: ["to"], error: "rangeInvalid" });

export const bookingSchema = z
  .object({
    unitTypeId: z.uuid(),
    from: isoDate,
    to: isoDate,
    guests: number(1, 50, "guestsInvalid"),
    name: z.string().trim().min(1, { error: "nameRequired" }).max(120, { error: "nameLong" }),
    phone: z.string().trim().min(3, { error: "phoneRequired" }).max(40, { error: "phoneLong" }),
    email: z.union([z.literal(""), z.string().trim().toLowerCase().pipe(z.email({ error: "emailInvalid" }))]).optional(),
    notes: z.string().trim().max(1000, { error: "notesLong" }).optional(),
    unitId: z.union([z.literal(""), z.uuid()]).optional(),
    total: z.string().optional(),
  })
  .refine((v) => v.to > v.from, { path: ["to"], error: "rangeInvalid" });

export const statusSchema = z.object({ id: z.uuid(), status: z.enum(["checked_in", "checked_out"]) });
export const cancelSchema = z.object({
  id: z.uuid(),
  reason: z.string().trim().max(200, { error: "reasonLong" }).optional(),
});

export type FormState = { error?: string; fieldErrors?: Record<string, string>; done?: boolean };
