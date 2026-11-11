import { createHmac } from "node:crypto";
import { expect, type Page } from "@playwright/test";

export const PORT = 3100;
export const APP = `http://app.alojar.localhost:${PORT}`;
export const ADMIN = `http://admin.alojar.localhost:${PORT}`;
export const PASSWORD = "E2e-Passw0rd!";

export const users = {
  ownerA: "owner-a@e2e.invalid",
  ownerB: "owner-b@e2e.invalid",
  invitee: "invitee@e2e.invalid",
  platform: "platform@e2e.invalid",
} as const;

/** Fills the sign-in form. The caller decides where the person should land. */
export async function signIn(page: Page, base: string, email: string, path = "/auth/login") {
  await page.goto(`${base}${path}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Ingresar" }).click();
}

/** RFC 6238 time-based one-time password (SHA-1, 30 s, 6 digits), as authenticator apps compute it. */
export function totp(secret: string, now = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/[\s=]/g, "").toUpperCase()) {
    bits += alphabet.indexOf(char).toString(2).padStart(5, "0");
  }
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const hmac = createHmac("sha1", bytes).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString();
  return code.padStart(6, "0");
}

/** Our own alert messages (Next adds an invisible route announcer with the same role). */
export const alertOf = (page: Page) => page.locator('p[role="alert"]');

/**
 * Status of a GET made with the page's cookies, redirects not followed.
 * (An empty 404 body makes the browser itself refuse to navigate, so we ask directly.)
 */
export async function expectStatus(page: Page, url: string, status: number) {
  // Node cannot resolve *.localhost, so connect to 127.0.0.1 and send the real host.
  const target = new URL(url);
  const cookies = await page.context().cookies(url);
  const response = await page.request.get(`http://127.0.0.1:${target.port}${target.pathname}${target.search}`, {
    maxRedirects: 0,
    headers: { host: target.host, cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") },
  });
  expect(response.status(), `GET ${url}`).toBe(status);
}
