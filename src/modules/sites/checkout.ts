import { logger } from "@/lib/logger";
import type { createOrder, refreshTokens } from "@/modules/payments";

/**
 * The steps of the public Mercado Pago checkout (ADR 0020), free of any import that touches secrets so they can be
 * tested. checkout-server.ts supplies the real service-role client and Mercado Pago functions.
 */
type Row = {
  link_id: string;
  amount: number | string;
  org_id: string;
  url: string | null;
  token_enc: string;
  refresh_enc: string | null;
  token_expires_at: string | null;
};

export type CheckoutDeps = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
  tokenKey: string | undefined;
  appId: string | undefined;
  clientSecret: string | undefined;
  createOrder: typeof createOrder;
  refreshTokens: typeof refreshTokens;
  decrypt: (value: string, key: string) => string;
  encrypt: (value: string, key: string) => string;
  now: () => number;
};

export type CheckoutOutcome = { ok: true; url: string } | { ok: false };

const WEEK = 7 * 24 * 3600 * 1000;
/** A Mercado Pago order must not outlive the 30 minutes the dates are held. */
const ORDER_LIFETIME = "PT30M";

export async function startCheckout(deps: CheckoutDeps, input: { bookingId: string; title: string }): Promise<CheckoutOutcome> {
  const prepared = await deps.rpc("checkout_prepare", { p_booking_id: input.bookingId });
  if (prepared.error) {
    logger.error({ event: "sites.checkout_prepare_failed", code: prepared.error.code ?? "unknown" });
    return { ok: false };
  }
  const row = (prepared.data as Row[] | null)?.[0];
  if (!row) return { ok: false };
  // A checkout already exists for this booking: send the guest to it instead of creating a second one.
  if (row.url) return { ok: true, url: row.url };

  try {
    if (!deps.tokenKey) throw new Error("no_key");
    let token = deps.decrypt(row.token_enc, deps.tokenKey);
    const expiring = row.token_expires_at ? new Date(row.token_expires_at).getTime() - deps.now() < WEEK : false;
    if (expiring && row.refresh_enc && deps.appId && deps.clientSecret) {
      try {
        const fresh = await deps.refreshTokens({ appId: deps.appId, clientSecret: deps.clientSecret, refreshToken: deps.decrypt(row.refresh_enc, deps.tokenKey) });
        await deps.rpc("checkout_rotate_tokens", {
          p_org: row.org_id,
          p_access_enc: deps.encrypt(fresh.access_token, deps.tokenKey),
          p_refresh_enc: fresh.refresh_token ? deps.encrypt(fresh.refresh_token, deps.tokenKey) : null,
          p_expires_at: fresh.expires_in ? new Date(deps.now() + fresh.expires_in * 1000).toISOString() : null,
        });
        token = fresh.access_token;
      } catch {
        // A failed refresh is not fatal while the current token still works.
      }
    }
    const order = await deps.createOrder({ accessToken: token, linkId: row.link_id, amountMinor: Number(row.amount), title: input.title, expiration: ORDER_LIFETIME });
    const attached = await deps.rpc("checkout_attach", { p_link_id: row.link_id, p_order_id: order.id, p_checkout_url: order.checkout_url });
    if (attached.error) throw new Error("attach_failed");
    return { ok: true, url: order.checkout_url };
  } catch {
    await deps.rpc("checkout_discard", { p_link_id: row.link_id });
    // Free the dates now so the guest can try again without waiting for the hold to expire.
    await deps.rpc("checkout_release", { p_booking_id: input.bookingId });
    logger.error({ event: "sites.checkout_failed", code: "provider" });
    return { ok: false };
  }
}

