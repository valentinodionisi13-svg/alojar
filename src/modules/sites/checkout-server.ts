import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createOrder, decryptToken, encryptToken, mercadopagoEnv, refreshTokens } from "@/modules/payments";
import { startCheckout, type CheckoutOutcome } from "./checkout";

/**
 * Public Mercado Pago checkout (ADR 0020). This is the ONLY file of the sites module allowed to use the
 * service-role client. It does one thing: for a held booking paid with Mercado Pago, create the order with the
 * organization's own token and return the payment page address (the steps live in checkout.ts).
 *
 * - The amount and the organization come from the booking in the database, never from the browser.
 * - The token is decrypted in checkout.ts, used once and never returned or logged.
 * - Only the signed webhook confirms a payment (ADR 0018); nothing here marks anything as paid.
 */
/** The real dependencies: service-role client, Mercado Pago client and the application's keys. */
export async function startMercadoPagoCheckout(input: { bookingId: string; title: string }): Promise<CheckoutOutcome> {
  const admin = createAdminClient();
  return startCheckout(
    {
      rpc: (fn, args) => admin.rpc(fn, args),
      tokenKey: mercadopagoEnv.tokenKey,
      appId: mercadopagoEnv.appId,
      clientSecret: mercadopagoEnv.clientSecret,
      createOrder,
      refreshTokens,
      decrypt: decryptToken,
      encrypt: encryptToken,
      now: Date.now,
    },
    input,
  );
}
