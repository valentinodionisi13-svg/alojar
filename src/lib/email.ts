import "server-only";
import { brand } from "@/config/brand";
import { logger } from "@/lib/logger";

export type OutgoingEmail = { to: string; subject: string; text: string; html: string };

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** A From header with a display name that cannot break out of its quotes. */
export function fromHeader(displayName: string, address = brand.email.from): string {
  const name = displayName.replace(/["<>\r\n\\]/g, "").trim() || brand.name;
  return `"${name}" <${address}>`;
}

/**
 * Sends one email through Resend's REST API (no extra dependency).
 * Without RESEND_API_KEY it does nothing, so the app works before email is set up.
 * Never throws and never logs addresses or contents: only that it happened.
 */
export async function sendEmail(message: OutgoingEmail, displayName: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    logger.info({ event: "email.skipped", code: "no_api_key" });
    return false;
  }
  try {
    const response = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromHeader(displayName), to: [message.to], subject: message.subject, text: message.text, html: message.html }),
    });
    if (!response.ok) {
      logger.error({ event: "email.failed", status: response.status });
      return false;
    }
    return true;
  } catch {
    logger.error({ event: "email.failed", code: "network" });
    return false;
  }
}
