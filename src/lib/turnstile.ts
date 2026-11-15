import { logger } from "@/lib/logger";

/**
 * Cloudflare Turnstile: tells people from bots on the public forms (ADR 0023).
 * Off until TURNSTILE_SECRET_KEY exists, so the forms keep working while the keys are being created.
 * When it is on, any failure (missing token, rejected token, Cloudflare unreachable) blocks the request.
 */
export function turnstileEnabled(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

export async function verifyTurnstile(token: string | null | undefined, ip: string | null): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;
  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip) body.set("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      logger.error({ event: "turnstile.verify_http_error", status: res.status });
      return false;
    }
    const json = (await res.json()) as { success?: boolean };
    return json.success === true;
  } catch {
    logger.error({ event: "turnstile.verify_unreachable" });
    return false;
  }
}
