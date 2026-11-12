import { z } from "zod";
import { orderSchema, toDecimal, type MpOrder } from "./orders";

const API = "https://api.mercadopago.com";
const AUTH = "https://auth.mercadopago.com/authorization";

type Fetch = typeof fetch;

const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  expires_in: z.number().optional(),
  user_id: z.union([z.string(), z.number()]).transform(String),
  live_mode: z.boolean().optional(),
});
export type MpTokens = z.infer<typeof tokenSchema>;

export function authorizationUrl(input: { appId: string; redirectUri: string; state: string }): string {
  const url = new URL(AUTH);
  url.searchParams.set("client_id", input.appId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("platform_id", "mp");
  url.searchParams.set("state", input.state);
  url.searchParams.set("redirect_uri", input.redirectUri);
  return url.toString();
}

async function post(path: string, init: { headers?: Record<string, string>; body: unknown }, doFetch: Fetch) {
  const res = await doFetch(`${API}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...init.headers },
    body: JSON.stringify(init.body),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`mercadopago_${res.status}`);
  return res.json();
}

/** Response fields and refresh parameters are unverified (ADR 0018): parsing is strict so a mismatch fails loudly. */
export async function exchangeCode(
  input: { appId: string; clientSecret: string; code: string; redirectUri: string },
  doFetch: Fetch = fetch,
): Promise<MpTokens> {
  const body = await post(
    "/oauth/token",
    { body: { client_id: input.appId, client_secret: input.clientSecret, code: input.code, redirect_uri: input.redirectUri, grant_type: "authorization_code" } },
    doFetch,
  );
  return tokenSchema.parse(body);
}

export async function refreshTokens(
  input: { appId: string; clientSecret: string; refreshToken: string },
  doFetch: Fetch = fetch,
): Promise<MpTokens> {
  const body = await post(
    "/oauth/token",
    { body: { client_id: input.appId, client_secret: input.clientSecret, grant_type: "refresh_token", refresh_token: input.refreshToken } },
    doFetch,
  );
  return tokenSchema.parse(body);
}

const createdSchema = z.object({ id: z.string().min(1), checkout_url: z.string().url() });

/** Checkout Pro through the Orders API: type online, processing_mode manual (per the create-order page). */
export async function createOrder(
  input: { accessToken: string; linkId: string; amountMinor: number; title: string; expiration?: string },
  doFetch: Fetch = fetch,
) {
  const amount = toDecimal(input.amountMinor);
  const body = await post(
    "/v1/orders",
    {
      headers: { authorization: `Bearer ${input.accessToken}`, "x-idempotency-key": input.linkId },
      body: {
        type: "online",
        processing_mode: "manual",
        total_amount: amount,
        external_reference: input.linkId,
        expiration_time: input.expiration ?? "P2D",
        items: [{ title: input.title, unit_price: amount, quantity: 1 }],
      },
    },
    doFetch,
  );
  return createdSchema.parse(body);
}

/** Re-fetch: the notification is only a hint; what the provider says now is what we trust. */
export async function getOrder(input: { accessToken: string; orderId: string }, doFetch: Fetch = fetch): Promise<MpOrder> {
  const res = await doFetch(`${API}/v1/orders/${encodeURIComponent(input.orderId)}`, {
    headers: { authorization: `Bearer ${input.accessToken}`, accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`mercadopago_${res.status}`);
  return orderSchema.parse(await res.json());
}
