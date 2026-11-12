import "server-only";
import { createClient } from "@/lib/supabase/server";
import { refreshTokens } from "./client";
import { decryptToken, encryptToken } from "./crypto";
import { mercadopagoEnv } from "./env";

const WEEK = 7 * 24 * 3600 * 1000;

/**
 * Decrypted access token of the caller's organization, refreshed when it is close to expiring.
 * The organization comes from the session through the database function, never from input.
 * Returns null when no account is connected.
 */
export async function getAccessToken(): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_payment_account_secrets");
  if (error) throw new Error("secrets_unavailable");
  const row = (data as { access_token_enc: string; refresh_token_enc: string | null; expires_at: string | null }[] | null)?.[0];
  if (!row) return null;
  const key = mercadopagoEnv.tokenKey;
  let token = decryptToken(row.access_token_enc, key);

  const expiring = row.expires_at ? new Date(row.expires_at).getTime() - Date.now() < WEEK : false;
  if (expiring && row.refresh_token_enc && mercadopagoEnv.appId && mercadopagoEnv.clientSecret) {
    try {
      const fresh = await refreshTokens({
        appId: mercadopagoEnv.appId,
        clientSecret: mercadopagoEnv.clientSecret,
        refreshToken: decryptToken(row.refresh_token_enc, key),
      });
      const expiresAt = fresh.expires_in ? new Date(Date.now() + fresh.expires_in * 1000).toISOString() : null;
      await supabase.rpc("rotate_payment_account_tokens", {
        p_access_enc: encryptToken(fresh.access_token, key),
        p_refresh_enc: fresh.refresh_token ? encryptToken(fresh.refresh_token, key) : null,
        p_expires_at: expiresAt,
      });
      token = fresh.access_token;
    } catch {
      // A failed refresh is not fatal while the current token still works.
    }
  }
  return token;
}
