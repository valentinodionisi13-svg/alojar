import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { formatMoney, minorToInput } from "@/modules/accommodations";
import { RecordPaymentForm, ReverseForm } from "./forms";
import { depositMinor, type PaymentMethod } from "./schemas";

type Row = { id: string; kind: "payment" | "reversal"; amount_minor: number; method: PaymentMethod; reference: string | null; created_at: string; reverses_payment_id: string | null };

/** Payments of one booking: totals, the list, and the forms the person is allowed to use. */
export async function PaymentsSection({
  bookingId,
  status,
  totalMinor,
  currency,
  depositPercent,
  canRecord,
  canRefund,
}: {
  bookingId: string;
  status: string;
  totalMinor: number;
  currency: string;
  depositPercent: number;
  canRecord: boolean;
  canRefund: boolean;
}) {
  const t = await getTranslations("payments");
  const supabase = await createClient();
  const { data } = await supabase
    .from("payments")
    .select("id, kind, amount_minor, method, reference, created_at, reverses_payment_id")
    .eq("booking_id", bookingId)
    .order("created_at");
  const rows = (data ?? []) as Row[];
  const paid = rows.reduce((sum, r) => sum + (r.kind === "payment" ? Number(r.amount_minor) : -Number(r.amount_minor)), 0);
  const balance = Number(totalMinor) - paid;
  const deposit = depositMinor(Number(totalMinor), depositPercent);
  const reversed = new Set(rows.flatMap((r) => (r.reverses_payment_id ? [r.reverses_payment_id] : [])));
  const stamp = (iso: string) => new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const cancelled = status === "cancelled";

  return (
    <section aria-labelledby="payments-title" className="glass flex flex-col gap-4 rounded-panel p-6">
      <h2 id="payments-title" className="text-lg font-semibold">{t("title")}</h2>
      <dl className="grid grid-cols-3 gap-3 text-[15px]">
        <div className="glass-soft flex flex-col rounded-control px-3 py-2"><dt className="text-[13px] text-muted">{t("paid")}</dt><dd className="font-semibold" data-testid="paid-total">{formatMoney(paid, currency)}</dd></div>
        <div className="glass-soft flex flex-col rounded-control px-3 py-2"><dt className="text-[13px] text-muted">{t("balance")}</dt><dd className="font-semibold" data-testid="balance-total">{formatMoney(balance, currency)}</dd></div>
        <div className="glass-soft flex flex-col rounded-control px-3 py-2"><dt className="text-[13px] text-muted">{t("deposit", { percent: depositPercent })}</dt><dd className="font-semibold">{formatMoney(deposit, currency)}</dd></div>
      </dl>
      {!cancelled ? <p className="text-[14px] text-muted" data-testid="payment-state">{balance === 0 ? t("settled") : paid >= deposit && deposit > 0 ? t("depositCovered") : paid > 0 ? t("partial") : t("unpaid")}</p> : null}
      {cancelled && paid > 0 ? <p className="rounded-control bg-danger-tint p-3 text-[14px] text-danger">{t("cancelledWithPayments")}</p> : null}

      {rows.length ? (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id} className="glass-soft flex flex-col gap-2 rounded-control p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className={`font-medium ${r.kind === "reversal" ? "text-danger" : ""}`}>
                  {r.kind === "reversal" ? "−" : ""}{formatMoney(r.amount_minor, currency)} · {t(`methods.${r.method}`)}
                </span>
                <span className="text-[13px] text-muted">{stamp(r.created_at)}</span>
              </div>
              <p className="text-[13px] text-muted">
                {r.kind === "reversal" ? t("reversalLabel") : reversed.has(r.id) ? t("reversedLabel") : t("paymentLabel")}
                {r.reference ? ` · ${r.reference}` : ""}
              </p>
              {canRefund && r.kind === "payment" && !reversed.has(r.id) ? <ReverseForm id={r.id} /> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-[15px] text-muted">{t("none")}</p>}

      {canRecord && !cancelled && balance > 0 ? (
        <div className="flex flex-col gap-3 border-t border-white/40 pt-4">
          <h3 className="font-medium">{t("form.title")}</h3>
          <RecordPaymentForm bookingId={bookingId} suggested={minorToInput(Math.max(deposit - paid, 0) || balance)} />
        </div>
      ) : null}
    </section>
  );
}
