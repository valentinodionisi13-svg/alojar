import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";
import { escapeHtml, sendEmail } from "@/lib/email";
import { logger } from "@/lib/logger";
import { formatDay, formatMoney } from "@/modules/accommodations";

type BookingRow = {
  code: string; status: string; check_in: string; check_out: string; guests_count: number;
  total_minor: number; currency: string;
  unit_types: { name: string } | null; properties: { name: string } | null; guests: { full_name: string; email: string | null } | null;
};

/**
 * "Payment received" email to the guest, sent after the webhook recorded a Mercado Pago payment.
 * Reads with the service role (there is no signed-in user here) and sends nothing when the guest left no email.
 * Never throws: the payment is already recorded and the webhook must answer 200.
 */
export async function sendPaidEmail(admin: SupabaseClient, linkId: string): Promise<void> {
  try {
    const { data: link } = await admin.from("payment_links").select("booking_id, amount_minor").eq("id", linkId).maybeSingle();
    if (!link) return;
    const [{ data: booking }, { data: payments }] = await Promise.all([
      admin
        .from("bookings")
        .select("code, status, check_in, check_out, guests_count, total_minor, currency, unit_types(name), properties(name), guests(full_name, email)")
        .eq("id", link.booking_id)
        .maybeSingle(),
      admin.from("payments").select("kind, amount_minor").eq("booking_id", link.booking_id),
    ]);
    const b = booking as unknown as BookingRow | null;
    const to = b?.guests?.email;
    if (!b || !to) return;

    const paid = (payments ?? []).reduce((sum, p) => sum + (p.kind === "reversal" ? -1 : 1) * Number(p.amount_minor), 0);
    const balance = Math.max(0, Number(b.total_minor) - paid);
    const money = (minor: number) => formatMoney(minor, b.currency);
    const property = b.properties?.name ?? "";
    const tr = await getTranslations({ locale: "es", namespace: "publicSite.booking.paidEmail" });

    const lines = [
      tr("hello", { name: b.guests?.full_name ?? "" }),
      tr("received", { amount: money(Number(link.amount_minor)) }),
      b.status === "confirmed" ? tr("confirmed", { code: b.code }) : tr("code", { code: b.code }),
      tr("stay", {
        unit: b.unit_types?.name ?? "", property,
        checkIn: formatDay(b.check_in, { day: "numeric", month: "long" }),
        checkOut: formatDay(b.check_out, { day: "numeric", month: "long" }),
        guests: b.guests_count,
      }),
      balance > 0 ? tr("balance", { balance: money(balance) }) : tr("settled"),
      tr("lookup"),
    ];
    await sendEmail(
      { to, subject: tr("subject", { code: b.code, property }), text: lines.join("\n\n"), html: lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("") },
      property,
    );
  } catch {
    logger.error({ event: "payments.paid_email_failed", code: "unexpected" });
  }
}
