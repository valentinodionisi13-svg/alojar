import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { authorizationUrl, createOrder, exchangeCode } from "./client";
import { decryptToken, encryptToken } from "./crypto";
import { interpretOrder, toDecimal, toMinor } from "./orders";
import { processNotification } from "./notifications";
import { parseSignatureHeader, signatureManifest, verifySignature } from "./signature";

const key = randomBytes(32).toString("base64");

describe("token encryption", () => {
  it("round-trips and never repeats the output", () => {
    const a = encryptToken("APP_USR-secret", key);
    expect(a).not.toContain("APP_USR");
    expect(decryptToken(a, key)).toBe("APP_USR-secret");
    expect(encryptToken("APP_USR-secret", key)).not.toBe(a);
  });
  it("refuses a different key or tampered data", () => {
    const blob = encryptToken("x", key);
    expect(() => decryptToken(blob, randomBytes(32).toString("base64"))).toThrow();
    expect(() => decryptToken(blob.slice(0, -2) + "AA", key)).toThrow();
  });
  it("refuses a missing or short key", () => {
    expect(() => encryptToken("x", undefined)).toThrow();
    expect(() => encryptToken("x", Buffer.from("short").toString("base64"))).toThrow();
  });
});

describe("signature", () => {
  const secret = "whsec";
  const sign = (dataId: string, requestId: string, ts: string) =>
    createHmac("sha256", secret).update(signatureManifest(dataId, requestId, ts)).digest("hex");

  it("parses the header", () => {
    expect(parseSignatureHeader("ts=123,v1=abc")).toEqual({ ts: "123", v1: "abc" });
    expect(parseSignatureHeader("garbage")).toBeNull();
    expect(parseSignatureHeader(null)).toBeNull();
  });
  it("lowercases an alphanumeric id in the manifest", () => {
    expect(signatureManifest("ORD01", "req", "9")).toBe("id:ord01;request-id:req;ts:9;");
  });
  it("accepts a correct signature and rejects every alteration", () => {
    const v1 = sign("ORD01", "req-1", "1700");
    const ok = { secret, header: `ts=1700,v1=${v1}`, requestId: "req-1", dataId: "ORD01" };
    expect(verifySignature(ok)).toBe(true);
    expect(verifySignature({ ...ok, dataId: "ORD02" })).toBe(false);
    expect(verifySignature({ ...ok, requestId: "req-2" })).toBe(false);
    expect(verifySignature({ ...ok, header: `ts=1701,v1=${v1}` })).toBe(false);
    expect(verifySignature({ ...ok, secret: "other" })).toBe(false);
    expect(verifySignature({ ...ok, secret: undefined })).toBe(false);
    expect(verifySignature({ ...ok, header: null })).toBe(false);
  });
});

describe("order status", () => {
  const base = { id: "O1", external_reference: "link-1", total_amount: "150.00", transactions: { payments: [{ id: "P1" }] } };
  it("is paid only for processed + accredited", () => {
    expect(interpretOrder({ ...base, status: "processed", status_detail: "accredited" })).toEqual({ kind: "paid", paymentId: "P1", amountMinor: 15000 });
    expect(interpretOrder({ ...base, status: "processed", status_detail: "partially_refunded" })).toEqual({ kind: "ignore" });
    for (const status of ["created", "processing", "action_required", "failed"]) {
      expect(interpretOrder({ ...base, status })).toEqual({ kind: "ignore" });
    }
  });
  it("recognises refunds and cancellations", () => {
    expect(interpretOrder({ ...base, status: "refunded", status_detail: "refunded" })).toEqual({ kind: "refunded", paymentId: "P1" });
    expect(interpretOrder({ ...base, status: "canceled", status_detail: "canceled" })).toEqual({ kind: "canceled" });
  });
  it("converts money without floats drifting", () => {
    expect(toMinor("1500.10")).toBe(150010);
    expect(toMinor(0.29)).toBe(29);
    expect(toMinor("abc")).toBeNull();
    expect(toDecimal(150010)).toBe("1500.10");
  });
});

describe("provider client", () => {
  const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
  it("builds the authorization URL", () => {
    const url = new URL(authorizationUrl({ appId: "123", redirectUri: "https://app.x.com/api/mercadopago/callback", state: "s" }));
    expect(url.origin + url.pathname).toBe("https://auth.mercadopago.com/authorization");
    expect(url.searchParams.get("client_id")).toBe("123");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("s");
  });
  it("creates an order with the link id as reference and idempotency key", async () => {
    const doFetch = vi.fn(() => json({ id: "O1", checkout_url: "https://pay.example/c/O1" })) as unknown as typeof fetch;
    const out = await createOrder({ accessToken: "tok", linkId: "link-1", amountMinor: 15000, title: "Reserva" }, doFetch);
    expect(out).toEqual({ id: "O1", checkout_url: "https://pay.example/c/O1" });
    const [url, init] = (doFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.mercadopago.com/v1/orders");
    const headers = init.headers as Record<string, string>;
    expect(headers["x-idempotency-key"]).toBe("link-1");
    expect(headers.authorization).toBe("Bearer tok");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ type: "online", processing_mode: "manual", total_amount: "150.00", external_reference: "link-1" });
  });
  it("fails loudly on provider errors and on unexpected shapes", async () => {
    await expect(createOrder({ accessToken: "t", linkId: "l", amountMinor: 100, title: "x" }, (() => json({}, 401)) as unknown as typeof fetch)).rejects.toThrow("mercadopago_401");
    await expect(exchangeCode({ appId: "1", clientSecret: "s", code: "c", redirectUri: "u" }, (() => json({ nope: true })) as unknown as typeof fetch)).rejects.toThrow();
  });
  it("reads the token answer", async () => {
    const out = await exchangeCode(
      { appId: "1", clientSecret: "s", code: "c", redirectUri: "u" },
      (() => json({ access_token: "a", refresh_token: "r", expires_in: 100, user_id: 77, live_mode: false })) as unknown as typeof fetch,
    );
    expect(out.user_id).toBe("77");
  });
});

describe("notifications", () => {
  const secret = "whsec";
  const sign = (dataId: string, requestId: string) =>
    `ts=1,v1=${createHmac("sha256", secret).update(signatureManifest(dataId, requestId, "1")).digest("hex")}`;

  function setup(opts: { begin?: boolean; account?: boolean; order?: unknown; recordError?: string; known?: boolean } = {}) {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const admin = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args });
        if (fn === "begin_webhook_event") return { data: opts.begin ?? true, error: null };
        if (fn.startsWith("record_") && opts.recordError) return { data: null, error: { message: opts.recordError } };
        return { data: "ok", error: null };
      }),
      from: (table: string) => table === "payments" ? ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.known ? { id: "pay-row" } : null, error: null }) }) }),
      }) : ({
        select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.account === false ? null : { access_token_enc: encryptToken("tok", key) }, error: null }) }) }) }),
      }),
    };
    const order = opts.order ?? { id: "ORD1", status: "processed", status_detail: "accredited", external_reference: "link-1", total_amount: "90.00", transactions: { payments: [{ id: "PAY1" }] } };
    const doFetch = vi.fn(async () => new Response(JSON.stringify(order))) as unknown as typeof fetch;
    return { calls, deps: { admin: admin as never, secret, tokenKey: key, doFetch }, doFetch };
  }
  const input = (over: Partial<{ signature: string | null; body: unknown }> = {}) => ({
    headers: { signature: over.signature === undefined ? sign("ORD1", "req") : over.signature, requestId: "req" },
    query: new URLSearchParams({ "data.id": "ORD1", type: "order" }),
    body: over.body ?? { id: "evt-1", type: "order", user_id: "77", data: { id: "ORD1" } },
  });

  it("rejects a bad or missing signature before touching anything", async () => {
    const s = setup();
    expect((await processNotification(input({ signature: "ts=1,v1=00" }), s.deps)).status).toBe(401);
    expect((await processNotification(input({ signature: null }), s.deps)).status).toBe(401);
    expect(s.calls).toHaveLength(0);
    expect(s.doFetch).not.toHaveBeenCalled();
  });
  it("records a paid order from the re-fetched data, not from the notification", async () => {
    const s = setup();
    const out = await processNotification(input({ body: { id: "evt-1", type: "order", user_id: "77", data: { id: "ORD1" }, amount: 999999 } }), s.deps);
    expect(out).toEqual({ status: 200, outcome: "paid" });
    expect(s.calls.find((c) => c.fn === "record_provider_payment")?.args).toEqual({
      p_link_id: "link-1", p_provider_payment_id: "PAY1", p_amount_minor: 9000, p_provider_user_id: "77",
    });
    expect(s.calls.at(-1)?.fn).toBe("finish_webhook_event");
  });
  it("tells the guest once when a new payment is recorded", async () => {
    const s = setup();
    const onPaid = vi.fn(async () => {});
    const out = await processNotification(input({ body: { id: "evt-1", type: "order", user_id: "77", data: { id: "ORD1" } } }), { ...s.deps, onPaid });
    expect(out.outcome).toBe("paid");
    expect(onPaid).toHaveBeenCalledExactlyOnceWith({ linkId: "link-1" });
  });
  it("does not email again when the payment was already recorded under another event", async () => {
    const s = setup({ known: true });
    const onPaid = vi.fn(async () => {});
    await processNotification(input(), { ...s.deps, onPaid });
    expect(onPaid).not.toHaveBeenCalled();
  });
  it("does not email when recording failed or the order is a refund", async () => {
    const failed = setup({ recordError: "boom" });
    const onPaid = vi.fn(async () => {});
    await processNotification(input(), { ...failed.deps, onPaid });
    const refund = setup({ order: { id: "ORD1", status: "refunded", status_detail: "refunded", external_reference: "link-1", transactions: { payments: [{ id: "PAY1" }] } } });
    await processNotification(input(), { ...refund.deps, onPaid });
    expect(onPaid).not.toHaveBeenCalled();
  });
  it("still answers 200 when the email step throws", async () => {
    const s = setup();
    const out = await processNotification(input(), { ...s.deps, onPaid: async () => { throw new Error("mail down"); } });
    expect(out).toEqual({ status: 200, outcome: "paid" });
  });
  it("does nothing for a duplicate event", async () => {
    const s = setup({ begin: false });
    expect(await processNotification(input(), s.deps)).toEqual({ status: 200, outcome: "duplicate" });
    expect(s.doFetch).not.toHaveBeenCalled();
  });
  it("records a refund", async () => {
    const s = setup({ order: { id: "ORD1", status: "refunded", status_detail: "refunded", external_reference: "link-1", transactions: { payments: [{ id: "PAY1" }] } } });
    expect((await processNotification(input(), s.deps)).outcome).toBe("refunded");
    expect(s.calls.find((c) => c.fn === "record_provider_refund")?.args).toEqual({ p_provider_payment_id: "PAY1", p_provider_user_id: "77" });
  });
  it("ignores orders that are not paid yet", async () => {
    const s = setup({ order: { id: "ORD1", status: "created", status_detail: "created", external_reference: "link-1" } });
    expect((await processNotification(input(), s.deps)).outcome).toBe("ignore");
    expect(s.calls.some((c) => c.fn.startsWith("record_"))).toBe(false);
  });
  it("closes the event for an unknown seller account", async () => {
    const s = setup({ account: false });
    expect(await processNotification(input(), s.deps)).toEqual({ status: 200, outcome: "unknown_account" });
    expect(s.doFetch).not.toHaveBeenCalled();
  });
  it("asks for a retry when recording fails temporarily, and closes on permanent refusals", async () => {
    expect((await processNotification(input(), setup({ recordError: "connection reset" }).deps)).status).toBe(500);
    const permanent = setup({ recordError: "amount_mismatch" });
    expect((await processNotification(input(), permanent.deps)).status).toBe(200);
    expect(permanent.calls.at(-1)?.fn).toBe("finish_webhook_event");
  });
  it("asks for a retry when the provider is down", async () => {
    const s = setup();
    s.deps.doFetch = (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
    expect((await processNotification(input(), s.deps)).status).toBe(500);
  });
});
