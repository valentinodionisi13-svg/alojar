import "server-only";
import { z } from "zod";
import { createPublicClient } from "@/lib/supabase/public";
import { readContent } from "./schemas";
import { TEMPLATES } from "./templates";

const unitTypeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable().optional(),
  kind: z.enum(["individual", "pooled"]),
  max_guests: z.number(),
  bedrooms: z.number().nullable().optional(),
  amenities: z.array(z.string()).default([]),
  from_price_minor: z.coerce.number().nullable().optional(),
});

const siteDataSchema = z.object({
  property: z.object({ name: z.string(), currency: z.string(), timezone: z.string() }),
  template: z.enum(TEMPLATES),
  content: z.unknown(),
  unit_types: z.array(unitTypeSchema),
  payment: z.object({
    mercadopago: z.boolean(),
    transfer: z.boolean(),
    charge_mode: z.enum(["deposit", "full"]),
    deposit_percent: z.coerce.number().nullable().optional(),
  }),
});

export type UnitTypeView = z.infer<typeof unitTypeSchema>;
export type SiteData = Omit<z.infer<typeof siteDataSchema>, "content"> & { content: ReturnType<typeof readContent> };

/** What a visitor sees for one stay: price, availability and the reasons a stay cannot be booked. */
export type StayQuote =
  | { ok: true; nights: number; totalMinor: number; dueNowMinor: number; freeUnits: number; maxGuests: number; minNights: number }
  | { ok: false; reason: "invalid_dates" | "check_in_in_past" | "no_rate" | "min_nights" | "unknown"; minNights?: number };

/** Loads a published site by subdomain. Returns null when it does not exist or is not published. */
export async function loadSite(subdomain: string): Promise<SiteData | null> {
  const { data, error } = await createPublicClient().rpc("site_content", { p_subdomain: subdomain });
  if (error || !data) return null;
  const parsed = siteDataSchema.safeParse(data);
  if (!parsed.success) return null;
  return { ...parsed.data, content: readContent(parsed.data.content) };
}

export async function quoteSiteStay(subdomain: string, unitTypeId: string, checkIn: string, checkOut: string): Promise<StayQuote> {
  const { data, error } = await createPublicClient().rpc("site_quote", {
    p_subdomain: subdomain,
    p_unit_type_id: unitTypeId,
    p_check_in: checkIn,
    p_check_out: checkOut,
  });
  if (error || !data) {
    const message = error?.message ?? "";
    const min = /min_nights:(\d+)/.exec(message);
    if (min) return { ok: false, reason: "min_nights", minNights: Number(min[1]) };
    for (const reason of ["invalid_dates", "check_in_in_past", "no_rate"] as const) {
      if (message.includes(reason)) return { ok: false, reason };
    }
    return { ok: false, reason: "unknown" };
  }
  const q = data as Record<string, unknown>;
  return {
    ok: true,
    nights: Number(q.nights),
    totalMinor: Number(q.total_minor),
    dueNowMinor: Number(q.due_now_minor),
    freeUnits: Number(q.free_units),
    maxGuests: Number(q.max_guests),
    minNights: Number(q.min_nights ?? 1),
  };
}
