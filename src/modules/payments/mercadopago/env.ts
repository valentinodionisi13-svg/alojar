import { brand } from "@/config/brand";

function read(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

/** Mercado Pago settings. Read lazily so a missing value fails where it is used, not at import. */
export const mercadopagoEnv = {
  get appId() {
    return read("MERCADOPAGO_APP_ID");
  },
  get clientSecret() {
    return read("MERCADOPAGO_CLIENT_SECRET");
  },
  get webhookSecret() {
    return read("MERCADOPAGO_WEBHOOK_SECRET");
  },
  /** Base64 of 32 random bytes. Encrypts the clients' tokens before they reach the database. */
  get tokenKey() {
    return read("PAYMENT_TOKEN_KEY");
  },
  get configured() {
    return Boolean(this.appId && this.clientSecret && this.tokenKey);
  },
};

/** Public address of the panel host: Mercado Pago redirects here after authorization. */
export function callbackUrl(config = brand): string {
  const scheme = config.rootDomain.endsWith(".localhost") ? "http" : "https";
  return `${scheme}://${config.hosts.app}/api/mercadopago/callback`;
}
