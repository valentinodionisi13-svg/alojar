"use server";

import { randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth/context";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { authorizationUrl, exchangeCode } from "./mercadopago/client";
import { encryptToken } from "./mercadopago/crypto";
import { callbackUrl, mercadopagoEnv } from "./mercadopago/env";

const STATE_COOKIE = "mp_oauth_state";

/** Sends the owner to Mercado Pago to authorize. The state cookie ties the answer to this browser. */
export async function startMercadoPagoConnection(): Promise<void> {
  await requirePermission("payment_accounts.manage");
  if (!mercadopagoEnv.configured) redirect("/ajustes/cobros?error=not_configured");
  const state = randomBytes(24).toString("base64url");
  const jar = await cookies();
  jar.set(STATE_COOKIE, state, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 600 });
  redirect(authorizationUrl({ appId: mercadopagoEnv.appId!, redirectUri: callbackUrl(), state }));
}

function sameState(a: string | undefined, b: string | null): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Called by the callback route. Returns the code of what happened, shown on the settings screen. */
export async function completeMercadoPagoConnection(input: { code: string | null; state: string | null }): Promise<"connected" | "denied" | "invalid_state" | "failed" | "account_in_use"> {
  const context = await requirePermission("payment_accounts.manage");
  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value;
  jar.delete(STATE_COOKIE);
  if (!sameState(expected, input.state)) return "invalid_state";
  if (!input.code) return "denied";
  if (!mercadopagoEnv.configured) return "failed";

  try {
    const tokens = await exchangeCode({
      appId: mercadopagoEnv.appId!,
      clientSecret: mercadopagoEnv.clientSecret!,
      code: input.code,
      redirectUri: callbackUrl(),
    });
    const key = mercadopagoEnv.tokenKey;
    const supabase = await createClient();
    const { error } = await supabase.rpc("connect_payment_account", {
      p_provider_user_id: tokens.user_id,
      p_access_enc: encryptToken(tokens.access_token, key),
      p_refresh_enc: tokens.refresh_token ? encryptToken(tokens.refresh_token, key) : null,
      p_expires_at: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null,
      p_live_mode: tokens.live_mode ?? false,
    });
    if (error) {
      if (error.message.includes("account_in_use")) return "account_in_use";
      logger.error({ event: "payments.connect_failed", organizationId: context.organizationId, code: error.code ?? "unknown" });
      return "failed";
    }
    revalidatePath("/ajustes/cobros");
    return "connected";
  } catch {
    logger.error({ event: "payments.connect_failed", organizationId: context.organizationId, code: "provider" });
    return "failed";
  }
}

export async function disconnectMercadoPago(): Promise<void> {
  const context = await requirePermission("payment_accounts.manage");
  const supabase = await createClient();
  const { error } = await supabase.rpc("disconnect_payment_account");
  if (error) logger.error({ event: "payments.disconnect_failed", organizationId: context.organizationId, code: error.code ?? "unknown" });
  revalidatePath("/ajustes/cobros");
  redirect("/ajustes/cobros");
}
