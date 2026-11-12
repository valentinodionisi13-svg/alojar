import { z } from "zod";

/** Closed list: the database stores the keys, labels live in messages/<locale>.json. */
export const AMENITIES = [
  "wifi",
  "parking",
  "pool",
  "kitchen",
  "airConditioning",
  "heating",
  "grill",
  "tv",
  "breakfast",
  "petsAllowed",
  "laundry",
  "view",
] as const;
export type Amenity = (typeof AMENITIES)[number];

export const KINDS = ["individual", "pooled"] as const;
export type UnitKind = (typeof KINDS)[number];

const MAX_PRICE_MINOR = 100_000_000_000; // 1.000.000.000,00 in minor units

/**
 * Parses a price typed by a person into minor units (integer), without floats.
 * Accepts "85000", "85.000", "85.000,50" and "85000,5". Returns null when invalid.
 */
export function parsePriceToMinor(input: string): number | null {
  const raw = input.trim().replace(/\s/g, "").replace(/^\$/, "");
  if (!raw) return null;
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.replace(/\./g, "").split(",");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(minor) && minor <= MAX_PRICE_MINOR ? minor : null;
}

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "dateInvalid" }).refine(
  (value) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
  },
  { error: "dateInvalid" },
);

/** Adds days to an ISO date (UTC, no time of day involved). */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const number = (min: number, max: number, error: string) =>
  z.coerce.number({ error }).int({ error }).min(min, { error }).max(max, { error });

export const unitTypeSchema = z.object({
  propertyId: z.uuid(),
  name: z.string().trim().min(1, { error: "nameRequired" }).max(80, { error: "nameLong" }),
  description: z.string().trim().max(2000, { error: "descriptionLong" }).optional(),
  kind: z.enum(KINDS, { error: "kindInvalid" }),
  maxGuests: number(1, 50, "guestsInvalid"),
  bedrooms: number(0, 50, "bedroomsInvalid"),
  amenities: z.array(z.enum(AMENITIES)).max(AMENITIES.length),
  quota: number(0, 500, "quotaInvalid").optional(),
  basePrice: z.string().optional(),
  minNights: number(1, 365, "minNightsInvalid").optional(),
});

export const updateUnitTypeSchema = unitTypeSchema.pick({
  name: true,
  description: true,
  maxGuests: true,
  bedrooms: true,
  amenities: true,
}).extend({ unitTypeId: z.uuid(), status: z.enum(["active", "inactive"]) });

export const unitSchema = z.object({
  unitTypeId: z.uuid(),
  /** Optional: when empty the action names it after its type ("Cabaña 3"). */
  name: z.string().trim().max(80, { error: "nameLong" }).optional(),
});

export const quotaSchema = z.object({ unitTypeId: z.uuid(), quota: number(0, 500, "quotaInvalid") });

export const baseRateSchema = z.object({
  unitTypeId: z.uuid(),
  price: z.string(),
  minNights: number(1, 365, "minNightsInvalid"),
});

export const seasonSchema = z
  .object({
    unitTypeId: z.uuid(),
    name: z.string().trim().min(1, { error: "nameRequired" }).max(80, { error: "nameLong" }),
    from: isoDate,
    to: isoDate,
    price: z.string(),
    minNights: number(1, 365, "minNightsInvalid"),
  })
  .refine((v) => v.to >= v.from, { path: ["to"], error: "rangeInvalid" });

export const blockSchema = z
  .object({
    target: z.string().min(3),
    from: isoDate,
    to: isoDate,
    quantity: number(1, 500, "quantityInvalid").optional(),
    reason: z.string().trim().max(200, { error: "reasonLong" }).optional(),
  })
  .refine((v) => v.to >= v.from, { path: ["to"], error: "rangeInvalid" });

export const idSchema = z.object({ id: z.uuid() });

export type FormState = { error?: string; fieldErrors?: Record<string, string>; done?: boolean };
