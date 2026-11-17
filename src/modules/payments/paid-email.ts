import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";
import { escapeHtml, sendEmail } from "@/lib/email";
import { logger } from "@/lib/logger";
import { formatDay, formatMoney } from "@/modules/accommodations";

// A booking has no direct relation to its property: it reaches it through its unit type.
type BookingRow = {
  code: string; status: string; check_in: string; check_out: string; guests_count: number;
  total_minor: number; currency: string;
  unit_types: { name: string; properties: { name: string } | null } | null;
  guests: { full_name: string; email: string | null } | null;
};

/**
 * "Payment received" email to the guest, sent after the webhook recorded a Mercado Pago payment.
 * Reads with the service role (there is no signed-in user here) and sends nothing when the guest left no email.
 * A failed read sends nothing and is logged (error code and link id only: no names, emails or amounts).
 * Never throws: the payment is already recorded and the webhook must answer 200.
 */
export async function sendPaidEmail(admin: SupabaseClient, linkId: string): Promise<void> {
  const entity = { entityType: "payment_link", entityId: linkId } as const;
  try {
    const { data: link, error: linkError } = await admin.from("payment_links").select("booking_id, amount_minor").eq("id", linkId).maybeSingle();
    if (linkError) {
      logger.error({ event: "payments.paid_email_failed", code: "link_read_failed", status: linkError.code ?? null, ...entity });
      return;
    }
    if (!link) {
      logger.warn({ event: "payments.paid_email_skipped", code: "link_not_found", ...entity });
      return;
    }
    const [{ data: booking, error: bookingError }, { data: payments, error: paymentsError }] = await Promise.all([
      admin
        .from("bookings")
        .select("code, status, check_in, check_out, guests_count, total_minor, currency, unit_types(name, properties(name)), guests(full_name, email)")
        .eq("id", link.booking_id)
        .maybeSingle(),
      admin.from("payments").select("kind, amount_minor").eq("booking_id", link.booking_id),
    ]);
    if (bookingError || paymentsError) {
      // Without the booking or the payments the email would be wrong (or empty): send nothing and leave a trace.
      logger.error({ event: "payments.paid_email_failed", code: "read_failed", status: bookingError?.code ?? paymentsError?.code ?? null, ...entity });
      return;
    }
    const b = booking as unknown as BookingRow | null;
    if (!b) {
      logger.warn({ event: "payments.paid_email_skipped", code: "booking_not_found", ...entity });
      return;
    }
    const to = b.guests?.email;
    if (!to) return; // The guest left no email: nothing to send, and that is normal.

    const paid = (payments ?? []).reduce((sum, p) => sum + (p.kind === "reversal" ? -1 : 1) * Number(p.amount_minor), 0);
    const balance = Math.max(0, Number(b.total_minor) - paid);
    const money = (minor: number) => formatMoney(minor, b.currency);
    const property = b.unit_types?.properties?.name ?? "";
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
    logger.error({ event: "payments.paid_email_failed", code: "unexpected", ...entity });
  }
}
