import { z } from "zod";

export { isValidSlug, slugify } from "@/lib/slug";

/** Argentine pesos only for now (product owner, 2026-11-11). Add codes here to enable more. */
export const CURRENCIES = ["ARS"] as const;

export const createPropertySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "nameRequired" })
    .max(120, { error: "nameLong" }),
  currency: z.enum(CURRENCIES, { error: "currencyInvalid" }),
});

export const setStatusSchema = z.object({
  propertyId: z.uuid(),
  status: z.enum(["active", "inactive"]),
});

export type PropertyFieldErrors = Partial<Record<"name" | "currency", string>>;
export type PropertyFormState = { error?: string; fieldErrors?: PropertyFieldErrors };

export const depositSchema = z.object({
  propertyId: z.uuid(),
  percent: z.coerce.number().int().min(0).max(100),
});
