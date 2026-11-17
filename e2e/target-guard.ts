/**
 * Where the browser tests may run. They create users, organizations, bookings and payments, so they only ever touch the
 * LOCAL Supabase stack (`supabase start`): `localhost` or `127.0.0.1`, over http or https, on any port. There is no setting
 * that allows a remote host (ADR 0026: staging is local). The former E2E_ALLOWED_HOST is gone and is refused if it is still set.
 *
 * Fail closed: anything missing, malformed or ambiguous is refused, nothing falls back to a default, and the production
 * domains are refused first, with their own message, whatever else is configured.
 */

/** The production site and the production Supabase project. Every subdomain of them is production too. */
export const PRODUCTION_DOMAINS = ["lagunear.com.ar", "eghvgpkjcjdfhjpoiftl.supabase.co"] as const;
/** The only hosts accepted. Exact match: no look-alikes, no other 127.x address, no IPv6. */
export const LOOPBACK_HOSTS = ["localhost", "127.0.0.1"] as const;

export type E2eTarget = { url: string; key: string };

export function isProductionHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.+$/, "");
  return PRODUCTION_DOMAINS.some((domain) => normalized === domain || normalized.endsWith(`.${domain}`));
}

/** A Supabase secret key (`sb_secret_...`) or a legacy JWT whose role is service_role. */
function isSecretKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const parts = key.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { role?: unknown };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

function refuse(reason: string): never {
  throw new Error(`E2E refused: ${reason}`);
}

/** The setting that used to allow one remote host. Removed: keeping it silently ignored would let someone believe it still works. */
const REMOVED_REMOTE_SETTING = "E2E_ALLOWED_HOST";

export function resolveE2eTarget(env: Record<string, string | undefined>): E2eTarget {
  const rawUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!rawUrl || !key) {
    refuse("set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY for a LOCAL Supabase (supabase start). Nothing defaults to a real project.");
  }
  if (rawUrl !== rawUrl.trim() || /\s/.test(key)) refuse("the URL and the key must not contain spaces or line breaks.");
  // NEXT_PUBLIC_* values are shipped to every browser: a secret key must never be put in this one.
  if (isSecretKey(key)) refuse("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a secret (service-role) key. Use the publishable key: it is sent to the browser.");

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return refuse("NEXT_PUBLIC_SUPABASE_URL is not a valid URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") refuse(`the URL scheme ${parsed.protocol} is not accepted (only http or https).`);
  if (parsed.username || parsed.password) refuse("the Supabase URL must not carry credentials.");
  if ((parsed.pathname !== "/" && parsed.pathname !== "") || parsed.search || parsed.hash) {
    refuse("the Supabase URL must be a bare address (no path, query or fragment).");
  }

  const host = parsed.hostname;
  // Production first and unconditionally: no setting below can override it.
  if (isProductionHost(host)) refuse(`${host} is a production host. The browser tests write data and are never run against it.`);
  if (env[REMOVED_REMOTE_SETTING]) {
    refuse(`${REMOVED_REMOTE_SETTING} no longer exists: the browser tests only run against the local Supabase (supabase start). Unset it.`);
  }
  if (!(LOOPBACK_HOSTS as readonly string[]).includes(host)) {
    refuse(`${host} is neither localhost nor 127.0.0.1. The browser tests only run against the local Supabase (supabase start); no setting allows a remote host.`);
  }
  return { url: parsed.origin, key };
}
