"use server";

import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { logger } from "@/lib/logger";
import { createPublicClient } from "@/lib/supabase/public";
import { verifyTurnstile } from "@/lib/turnstile";
import { formatDay, formatMoney } from "@/modules/accommodations";
import { lookupSchema, type LookupState } from "./lookup-schemas";
import { loadSite } from "./public-data";
import { subdomainFromHost } from "./public-host";

type Row = {
  code: string; status: NonNullable<LookupState["result"]>["status"]; check_in: string; check_out: string; guests: number;
  total_minor: number; paid_minor: number; currency: string; property_name: string; unit_type_name: string; hold_expires_at: string | null;
};

/** A guest finds their booking by code and the last four phone digits. A wrong pair always gets the same answer. */
export async function lookupBooking(_prev: LookupState, formData: FormData): Promise<LookupState> {
  const t = await getTranslations("publicSite.lookup.errors");
  const requestHeaders = await headers();
  const subdomain = subdomainFromHost(requestHeaders.get("host"));
  if (!subdomain) return { error: t("generic") };
  const human = await verifyTurnstile(formData.get("cf-turnstile-response")?.toString(), requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null);
  if (!human) return { error: t("robotCheck") };

  const typed = { code: formData.get("code")?.toString() ?? "", phone: formData.get("phone")?.toString() ?? "" };
  // Typed values come back so the form (which React clears after each action) keeps them on an error.
  const values = { code: typed.code.slice(0, 6), phone: typed.phone.slice(0, 4) };
  const parsed = lookupSchema.safeParse({ code: typed.code, phoneLast4: typed.phone });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] === "phoneLast4" ? "phone" : "code";
      if (!fieldErrors[key]) fieldErrors[key] = t(issue.message as never);
    }
    return { fieldErrors, values };
  }

  const { data, error } = await createPublicClient().rpc("site_booking_lookup", {
    p_subdomain: subdomain, p_code: parsed.data.code, p_phone_last4: parsed.data.phoneLast4,
  });
  if (error || !data) {
    if (!(error?.message ?? "").includes("booking_not_found")) logger.error({ event: "sites.lookup_failed", code: error?.code ?? "unknown" });
    return { error: t("notFound"), values };
  }
  const row = data as Row;
  const timezone = (await loadSite(subdomain))?.property.timezone ?? "America/Argentina/Buenos_Aires";
  const deadline = row.hold_expires_at
    ? new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: timezone }).format(new Date(row.hold_expires_at)) + " hs"
    : undefined;
  return {
    result: {
      code: row.code, status: row.status, propertyName: row.property_name, unitTypeName: row.unit_type_name,
      checkIn: formatDay(row.check_in, { day: "numeric", month: "long" }), checkOut: formatDay(row.check_out, { day: "numeric", month: "long" }), guests: row.guests,
      total: formatMoney(row.total_minor, row.currency), paid: formatMoney(row.paid_minor, row.currency), deadline,
    },
  };
}
