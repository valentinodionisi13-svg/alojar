"use server";

import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { escapeHtml, sendEmail } from "@/lib/email";
import { logger } from "@/lib/logger";
import { createPublicClient } from "@/lib/supabase/public";
import { verifyTurnstile } from "@/lib/turnstile";
import { formatDay, formatMoney } from "@/modules/accommodations";
import { guestBookingSchema, type BookingState } from "./booking-schemas";
import { startMercadoPagoCheckout } from "./checkout-server";
import { loadSite } from "./public-data";
import { subdomainFromHost } from "./public-host";

const KNOWN = [
  "site_not_found", "invalid_method", "method_not_accepted", "check_in_in_past", "invalid_dates", "too_many_guests",
  "invalid_guest", "too_many_holds", "site_busy", "no_deposit_configured", "no_availability", "unit_not_available", "no_rate",
] as const;

type Created = {
  booking_id: string;
  code: string;
  method: "mercadopago" | "transfer";
  hold_expires_at: string;
  total_minor: number;
  due_now_minor: number;
  currency: string;
  property_name: string;
  unit_type_name: string;
  check_in: string;
  check_out: string;
  guests: number;
  transfer: { alias: string; whatsapp: string } | null;
};

/** "jueves 13 de noviembre, 15:30", in the property's own time zone. */
function formatDeadline(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: timezone }).format(new Date(iso)) + " hs";
}

/**
 * A guest books without an account. The site comes from the Host header; the database function
 * validates everything again, holds the dates and returns what the guest needs to pay.
 */
export async function createGuestBooking(_prev: BookingState, formData: FormData): Promise<BookingState> {
  const t = await getTranslations("publicSite.booking.errors");
  const requestHeaders = await headers();
  const subdomain = subdomainFromHost(requestHeaders.get("host"));
  if (!subdomain) return { error: t("site_not_found") };
  const human = await verifyTurnstile(formData.get("cf-turnstile-response")?.toString(), requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null);
  if (!human) return { error: t("robot_check") };

  const parsed = guestBookingSchema.safeParse({
    unitTypeId: formData.get("tipo"),
    checkIn: formData.get("llegada"),
    checkOut: formData.get("salida"),
    guests: formData.get("personas"),
    name: formData.get("name")?.toString() ?? "",
    phone: formData.get("phone")?.toString() ?? "",
    email: formData.get("email")?.toString() ?? "",
    method: formData.get("method"),
  });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!fieldErrors[key]) fieldErrors[key] = t(issue.message as never);
    }
    return { fieldErrors };
  }
  const d = parsed.data;

  const supabase = createPublicClient();
  const { data, error } = await supabase.rpc("site_create_booking", {
    p_subdomain: subdomain,
    p_unit_type_id: d.unitTypeId,
    p_check_in: d.checkIn,
    p_check_out: d.checkOut,
    p_guests: d.guests,
    p_guest_name: d.name,
    p_guest_phone: d.phone,
    p_guest_email: d.email,
    p_method: d.method,
  });
  if (error || !data) {
    const message = error?.message ?? "";
    const min = /min_nights:(\d+)/.exec(message);
    if (min) return { error: t("min_nights", { n: Number(min[1]) }) };
    const known = KNOWN.find((code) => message.includes(code));
    if (!known) logger.error({ event: "sites.booking_failed", code: error?.code ?? "unknown" });
    return { error: t(known ?? "generic") };
  }
  const created = data as Created;

  const timezone = (await loadSite(subdomain))?.property.timezone ?? "America/Argentina/Buenos_Aires";
  const money = (minor: number) => formatMoney(minor, created.currency);
  const tr = await getTranslations("publicSite.booking");
  const result: BookingState["result"] = {
    code: created.code,
    method: created.method,
    propertyName: created.property_name,
    unitTypeName: created.unit_type_name,
    dueNow: money(created.due_now_minor),
    total: money(created.total_minor),
    deadline: formatDeadline(created.hold_expires_at, timezone),
  };
  if (created.method === "transfer" && created.transfer) {
    const text = tr("whatsappMessage", {
      code: created.code,
      property: created.property_name,
      unit: created.unit_type_name,
      checkIn: formatDay(created.check_in, { day: "numeric", month: "long" }),
      checkOut: formatDay(created.check_out, { day: "numeric", month: "long" }),
      guests: created.guests,
      due: money(created.due_now_minor),
      name: d.name,
    });
    result.transfer = { alias: created.transfer.alias, whatsappHref: `https://wa.me/${created.transfer.whatsapp}?text=${encodeURIComponent(text)}` };
  }
  if (created.method === "mercadopago") {
    const checkout = await startMercadoPagoCheckout({ bookingId: created.booking_id, title: tr("orderTitle", { property: created.property_name }) });
    if (!checkout.ok) return { error: t("checkout_failed") };
    result.checkoutUrl = checkout.url;
  }
  if (d.email) {
    const lines = [
      tr("email.hello", { name: d.name }),
      tr("email.code", { code: created.code }),
      tr("email.stay", { unit: created.unit_type_name, checkIn: formatDay(created.check_in, { day: "numeric", month: "long" }), checkOut: formatDay(created.check_out, { day: "numeric", month: "long" }), guests: created.guests }),
      tr("email.due", { due: money(created.due_now_minor), total: money(created.total_minor) }),
      tr("email.deadline", { deadline: result.deadline }),
      created.method === "transfer" && created.transfer ? tr("email.transfer", { alias: created.transfer.alias }) : tr("email.mercadopago"),
    ];
    await sendEmail(
      { to: d.email, subject: tr("email.subject", { code: created.code, property: created.property_name }), text: lines.join("\n\n"), html: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("") },
      created.property_name,
    );
  }
  return { result };
}
