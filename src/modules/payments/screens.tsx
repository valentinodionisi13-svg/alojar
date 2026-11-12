import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getMemberContext } from "@/lib/auth/context";
import { createClient } from "@/lib/supabase/server";
import { formatMoney, minorToInput } from "@/modules/accommodations";
import { disconnectMercadoPago, startMercadoPagoConnection } from "./connection";
import { mercadopagoEnv } from "./mercadopago/env";
import { ConfirmTransferForm, PaymentLinkForm, PaymentSettingsForm, RecordPaymentForm, ReverseForm } from "./forms";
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
  payMethod = null,
  holdExpiresAt = null,
}: {
  bookingId: string;
  status: string;
  totalMinor: number;
  currency: string;
  depositPercent: number;
  canRecord: boolean;
  canRefund: boolean;
  payMethod?: string | null;
  holdExpiresAt?: string | null;
}) {
  const t = await getTranslations("payments");
  const supabase = await createClient();
  const { data } = await supabase
    .from("payments")
    .select("id, kind, amount_minor, method, reference, created_at, reverses_payment_id")
    .eq("booking_id", bookingId)
    .order("created_at");
  const rows = (data ?? []) as Row[];
  const { data: connected } = canRecord ? await supabase.rpc("payment_account_connected") : { data: false };
  const { data: links } = await supabase
    .from("payment_links")
    .select("id, amount_minor, checkout_url")
    .eq("booking_id", bookingId)
    .eq("status", "pending")
    .not("checkout_url", "is", null)
    .order("created_at", { ascending: false });
  const paid = rows.reduce((sum, r) => sum + (r.kind === "payment" ? Number(r.amount_minor) : -Number(r.amount_minor)), 0);
  const balance = Number(totalMinor) - paid;
  const deposit = depositMinor(Number(totalMinor), depositPercent);
  const reversed = new Set(rows.flatMap((r) => (r.reverses_payment_id ? [r.reverses_payment_id] : [])));
  const stamp = (iso: string) => new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const cancelled = status === "cancelled";
  const held = status === "pending_payment";

  return (
    <section aria-labelledby="payments-title" className="glass flex flex-col gap-4 rounded-panel p-6">
      <h2 id="payments-title" className="text-lg font-semibold">{t("title")}</h2>
      <dl className="grid grid-cols-3 gap-3 text-[15px]">
        <div className="glass-soft flex flex-col rounded-control px-3 py-2"><dt className="text-[13px] text-muted">{t("paid")}</dt><dd className="font-semibold" data-testid="paid-total">{formatMoney(paid, currency)}</dd></div>
        <div className="glass-soft flex flex-col rounded-control px-3 py-2"><dt className="text-[13px] text-muted">{t("balance")}</dt><dd className="font-semibold" data-testid="balance-total">{formatMoney(balance, currency)}</dd></div>
        <div className="glass-soft flex flex-col rounded-control px-3 py-2"><dt className="text-[13px] text-muted">{t("deposit", { percent: depositPercent })}</dt><dd className="font-semibold">{formatMoney(deposit, currency)}</dd></div>
      </dl>
      {!cancelled && !held ? <p className="text-[14px] text-muted" data-testid="payment-state">{balance === 0 ? t("settled") : paid >= deposit && deposit > 0 ? t("depositCovered") : paid > 0 ? t("partial") : t("unpaid")}</p> : null}
      {cancelled && paid > 0 ? <p className="rounded-control bg-danger-tint p-3 text-[14px] text-danger">{t("cancelledWithPayments")}</p> : null}

      {held ? (
        <div className="flex flex-col gap-3 rounded-control bg-accent/10 p-4" data-testid="held-booking">
          <h3 className="font-medium">{t("pending.title")}</h3>
          <p className="text-[14px]">{payMethod === "transfer" ? t("pending.transferHint") : t("pending.mercadopagoHint")}</p>
          {holdExpiresAt ? <p className="text-[14px] text-muted">{t("pending.holdUntil", { when: stamp(holdExpiresAt) })}</p> : null}
          {canRecord && payMethod === "transfer" ? (
            <ConfirmTransferForm bookingId={bookingId} suggested={minorToInput(Math.max(deposit - paid, 0) || balance)} />
          ) : null}
        </div>
      ) : null}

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

      {links?.length ? (
        <div className="flex flex-col gap-2 border-t border-white/40 pt-4" data-testid="open-links">
          <h3 className="font-medium">{t("link.open")}</h3>
          <ul className="flex flex-col gap-2">
            {links.map((l) => (
              <li key={l.id} className="glass-soft flex flex-col gap-1 rounded-control p-3">
                <span className="text-[14px]">{formatMoney(l.amount_minor, currency)}</span>
                <input readOnly value={l.checkout_url ?? ""} aria-label={t("link.url")} className="min-h-11 glass-input rounded-control px-3 text-[13px]" />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {canRecord && connected === true && !cancelled && !held && balance > 0 ? (
        <div className="flex flex-col gap-3 border-t border-white/40 pt-4">
          <h3 className="font-medium">{t("link.title")}</h3>
          <p className="text-[14px] text-muted">{t("link.hint")}</p>
          <PaymentLinkForm bookingId={bookingId} suggested={minorToInput(Math.max(deposit - paid, 0) || balance)} />
        </div>
      ) : null}

      {canRecord && !cancelled && !held && balance > 0 ? (
        <div className="flex flex-col gap-3 border-t border-white/40 pt-4">
          <h3 className="font-medium">{t("form.title")}</h3>
          <RecordPaymentForm bookingId={bookingId} suggested={minorToInput(Math.max(deposit - paid, 0) || balance)} />
        </div>
      ) : null}
    </section>
  );
}

const RESULTS = ["connected", "denied", "invalid_state", "failed", "account_in_use", "not_configured"] as const;

/** Where the owner connects or disconnects the organization's Mercado Pago account. */
export async function CollectionsScreen({ result }: { result?: string }) {
  const context = await getMemberContext();
  if (!context?.permissions.has("payment_accounts.manage")) notFound();
  const t = await getTranslations("payments.collections");
  const ts = await getTranslations("payments.settings");
  const supabase = await createClient();
  const { data: account } = await supabase.from("payment_accounts").select("provider_user_id, live_mode").maybeSingle();
  const { data: settings } = await supabase
    .from("payment_settings")
    .select("accept_mercadopago, accept_transfer, transfer_alias, whatsapp_phone, charge_mode, transfer_hold_hours")
    .maybeSingle();
  const shown = RESULTS.find((r) => r === result);

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-[28px] font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-[15px] text-muted">{t("intro")}</p>
      </header>
      {shown ? <Alert tone={shown === "connected" ? "success" : "danger"}>{t(`results.${shown}`)}</Alert> : null}
      {!mercadopagoEnv.configured ? <Alert>{t("notConfigured")}</Alert> : null}
      <section className="glass flex flex-col gap-4 rounded-panel p-6">
        {account ? (
          <>
            <div className="flex flex-col gap-1">
              <h2 className="text-lg font-semibold">{t("connected")}</h2>
              <p className="text-[14px] text-muted">{account.live_mode ? t("liveMode") : t("testMode")}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <form action={startMercadoPagoConnection}><Button type="submit" variant="secondary">{t("reconnect")}</Button></form>
              <form action={disconnectMercadoPago}><Button type="submit" variant="secondary" className="text-danger">{t("disconnect")}</Button></form>
            </div>
          </>
        ) : (
          <>
            <p className="text-[15px] text-muted">{t("notConnected")}</p>
            <form action={startMercadoPagoConnection}><Button type="submit">{t("connect")}</Button></form>
          </>
        )}
      </section>

      <section aria-labelledby="settings-title" className="glass flex flex-col gap-4 rounded-panel p-6">
        <div className="flex flex-col gap-1">
          <h2 id="settings-title" className="text-lg font-semibold">{ts("title")}</h2>
          <p className="text-[14px] text-muted">{ts("intro")}</p>
        </div>
        <PaymentSettingsForm
          initial={{
            acceptMercadoPago: settings?.accept_mercadopago ?? true,
            acceptTransfer: settings?.accept_transfer ?? false,
            alias: settings?.transfer_alias ?? "",
            whatsapp: settings?.whatsapp_phone ?? "",
            chargeMode: settings?.charge_mode === "full" ? "full" : "deposit",
            holdHours: settings?.transfer_hold_hours ?? 24,
          }}
        />
      </section>
    </div>
  );
}
