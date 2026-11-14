import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptToken } from "./crypto";
import { getOrder } from "./client";
import { interpretOrder } from "./orders";
import { verifySignature } from "./signature";

export type NotificationInput = {
  headers: { signature: string | null; requestId: string | null };
  query: URLSearchParams;
  body: unknown;
};
export type NotificationResult = { status: 200 | 400 | 401 | 500; outcome: string };

type Deps = {
  admin: SupabaseClient;
  secret: string | undefined;
  tokenKey: string | undefined;
  doFetch?: typeof fetch;
  log?: (event: string, fields: { code?: string; status?: number | string }) => void;
  /** Called once, only when this notification recorded a payment that was not in the database yet. Must not throw. */
  onPaid?: (info: { linkId: string }) => Promise<void>;
};

const PROVIDER = "mercadopago";

function field(body: unknown, ...path: string[]): string | null {
  let cur: unknown = body;
  for (const key of path) {
    if (!cur || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[key];
  }
  return typeof cur === "string" || typeof cur === "number" ? String(cur) : null;
}

/**
 * Rule 10: verify the signature, claim the event (idempotent), re-fetch the order from the provider
 * with the seller's own token, and act only on what the provider says now.
 * Returns the HTTP status to answer; 200 also for events that are valid but need no action.
 */
export async function processNotification(input: NotificationInput, deps: Deps): Promise<NotificationResult> {
  const log = deps.log ?? (() => {});
  const dataId = input.query.get("data.id") ?? field(input.body, "data", "id");
  const valid = verifySignature({ secret: deps.secret, header: input.headers.signature, requestId: input.headers.requestId, dataId });
  if (!valid || !dataId) return { status: 401, outcome: "bad_signature" };

  const type = input.query.get("type") ?? field(input.body, "type");
  if (type && type !== "order") return { status: 200, outcome: "ignored_type" };

  const eventId = field(input.body, "id") ?? `${dataId}:${field(input.body, "action") ?? "update"}`;
  const claim = await deps.admin.rpc("begin_webhook_event", { p_provider: PROVIDER, p_event_id: eventId });
  if (claim.error) return { status: 500, outcome: "claim_failed" };
  if (claim.data === false) return { status: 200, outcome: "duplicate" };

  const sellerId = field(input.body, "user_id");
  if (!sellerId) {
    await deps.admin.rpc("finish_webhook_event", { p_provider: PROVIDER, p_event_id: eventId });
    return { status: 200, outcome: "no_seller" };
  }

  const account = await deps.admin
    .from("payment_accounts")
    .select("access_token_enc")
    .eq("provider", PROVIDER)
    .eq("provider_user_id", sellerId)
    .maybeSingle();
  if (account.error) return { status: 500, outcome: "account_lookup_failed" };
  if (!account.data) {
    await deps.admin.rpc("finish_webhook_event", { p_provider: PROVIDER, p_event_id: eventId });
    return { status: 200, outcome: "unknown_account" };
  }

  try {
    const token = decryptToken(account.data.access_token_enc, deps.tokenKey);
    const order = await getOrder({ accessToken: token, orderId: dataId }, deps.doFetch);
    const outcome = interpretOrder(order);
    let result = { error: null as { message?: string } | null };

    let alreadyRecorded = false;
    if (outcome.kind === "paid" && order.external_reference) {
      if (deps.onPaid) {
        const known = await deps.admin.from("payments").select("id").eq("provider_payment_id", outcome.paymentId).maybeSingle();
        alreadyRecorded = Boolean(known.data);
      }
      result = await deps.admin.rpc("record_provider_payment", {
        p_link_id: order.external_reference,
        p_provider_payment_id: outcome.paymentId,
        p_amount_minor: outcome.amountMinor,
        p_provider_user_id: sellerId,
      });
    } else if (outcome.kind === "refunded") {
      result = await deps.admin.rpc("record_provider_refund", { p_provider_payment_id: outcome.paymentId, p_provider_user_id: sellerId });
    } else if (outcome.kind === "canceled" && order.external_reference) {
      result = await deps.admin.rpc("cancel_provider_link", { p_link_id: order.external_reference, p_provider_user_id: sellerId });
    }

    if (result.error) {
      // Business refusals (amount or account mismatch, unknown link) will never succeed on retry: close the event.
      const permanent = /amount_mismatch|account_mismatch|unknown_link|unknown_payment/.test(result.error.message ?? "");
      log("payments.webhook_refused", { code: permanent ? "permanent" : "temporary" });
      if (!permanent) return { status: 500, outcome: "record_failed" };
    }
    await deps.admin.rpc("finish_webhook_event", { p_provider: PROVIDER, p_event_id: eventId });
    if (outcome.kind === "paid" && order.external_reference && !result.error && !alreadyRecorded && deps.onPaid) {
      // The money is recorded and the event closed: a failing email must never turn into a retry.
      await deps.onPaid({ linkId: order.external_reference }).catch(() => log("payments.paid_email_failed", { code: "unexpected" }));
    }
    return { status: 200, outcome: outcome.kind };
  } catch {
    log("payments.webhook_failed", { code: "provider_or_token" });
    return { status: 500, outcome: "processing_failed" };
  }
}
