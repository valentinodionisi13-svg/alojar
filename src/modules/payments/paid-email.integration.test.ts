// Integration test for sendPaidEmail: a REAL PostgREST (the Supabase local stack) and a FAKE Resend server started here.
// Nothing leaves the machine. It only runs when these variables are set, and only against a loopback address:
//
//   PAID_EMAIL_IT_URL        base URL of the local API (the one that serves /rest/v1), for example http://127.0.0.1:54321
//   PAID_EMAIL_IT_KEY        service-role key of that local stack
//   PAID_EMAIL_IT_LINK       id of a payment_links row whose booking has a guest with an email
//   PAID_EMAIL_IT_TO         that guest's email
//   PAID_EMAIL_IT_PROPERTY   name of the booking's property
//   PAID_EMAIL_IT_ANON_KEY   (optional) anon key of the same stack, to check what happens when a read is refused
//
// It reproduces the original defect: the booking read embedded properties(name) next to unit_types(name), PostgREST
// answered PGRST200, the error was dropped and no email was ever sent.
import { createServer, type Server } from "node:http";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const url = process.env.PAID_EMAIL_IT_URL;
const serviceKey = process.env.PAID_EMAIL_IT_KEY;
const linkId = process.env.PAID_EMAIL_IT_LINK;
const guestEmail = process.env.PAID_EMAIL_IT_TO;
const propertyName = process.env.PAID_EMAIL_IT_PROPERTY;
const anonKey = process.env.PAID_EMAIL_IT_ANON_KEY;
const enabled = Boolean(url && serviceKey && linkId && guestEmail && propertyName);

vi.mock("server-only", () => ({}));
// The real Spanish messages, so the email text is the one a guest would read.
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const messages = (await import("../../../messages/es.json")).default;
  return { getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) => createTranslator({ locale, namespace, messages } as never) };
});

import { sendPaidEmail } from "./paid-email";

type Captured = { path: string; authorization: string; body: { from: string; to: string[]; subject: string; text: string } };

describe.skipIf(!enabled)("sendPaidEmail against a real PostgREST and a fake Resend", () => {
  const captured: Captured[] = [];
  let fakeResend: Server;
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    const host = new URL(url as string).hostname;
    if (host !== "localhost" && host !== "127.0.0.1") {
      throw new Error(`Refusing to run: ${host} is not a loopback address. This test only runs against a local stack.`);
    }
    fakeResend = createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => (raw += chunk));
      request.on("end", () => {
        captured.push({ path: request.url ?? "", authorization: String(request.headers.authorization ?? ""), body: JSON.parse(raw || "{}") });
        response.writeHead(200, { "content-type": "application/json" });
        response.end('{"id":"fake-resend-1"}');
      });
    });
    await new Promise<void>((resolve) => fakeResend.listen(0, "127.0.0.1", resolve));
    const port = (fakeResend.address() as { port: number }).port;
    // Only Resend's address is redirected to the fake server; every other request (PostgREST) goes out untouched.
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return target.startsWith("https://api.resend.com/") ? realFetch(`http://127.0.0.1:${port}${new URL(target).pathname}`, init) : realFetch(input, init);
    });
    vi.stubEnv("RESEND_API_KEY", "integration-test-key");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await new Promise<void>((resolve) => fakeResend?.close(() => resolve()));
  });

  beforeEach(() => {
    captured.length = 0;
  });

  const client = (key: string) => createClient(url as string, key, { auth: { persistSession: false, autoRefreshToken: false } });

  it("sends exactly one email, to the guest, naming the property", async () => {
    await sendPaidEmail(client(serviceKey as string), linkId as string);
    expect(captured).toHaveLength(1);
    const [email] = captured;
    expect(email.path).toBe("/emails");
    expect(email.authorization).toBe("Bearer integration-test-key");
    expect(email.body.to).toEqual([guestEmail]);
    expect(email.body.from.startsWith(`"${propertyName}" <`)).toBe(true);
    expect(email.body.subject).toMatch(new RegExp(`^Pago recibido: reserva [A-Z0-9]{6} en ${propertyName}$`));
    expect(email.body.text).toContain(propertyName);
    expect(email.body.text).toMatch(/recibimos tu pago/);
    expect(email.body.text).toMatch(/Código de reserva|Tu reserva está confirmada/);
  });

  it("sends nothing for a link that does not exist, and does not throw", async () => {
    await expect(sendPaidEmail(client(serviceKey as string), "00000000-0000-4000-8000-000000000000")).resolves.toBeUndefined();
    expect(captured).toHaveLength(0);
  });

  it.skipIf(!anonKey)("sends nothing, and logs the failure, when the database refuses the read", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await sendPaidEmail(client(anonKey as string), linkId as string);
    expect(captured).toHaveLength(0);
    const lines = errors.mock.calls.map((call) => String(call[0]));
    errors.mockRestore();
    expect(lines.some((line) => line.includes('"event":"payments.paid_email_failed"') && line.includes('"code":"link_read_failed"'))).toBe(true);
    expect(lines.join("\n")).not.toContain(guestEmail as string);
  });
});
