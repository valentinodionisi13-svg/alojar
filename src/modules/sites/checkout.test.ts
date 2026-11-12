import { describe, expect, it, vi } from "vitest";
import { startCheckout, type CheckoutDeps } from "./checkout";

// Reversible stand-ins: the real AES helpers are covered by the Mercado Pago tests.
const encryptToken = (value: string, key: string) => `${key.slice(0, 4)}:${value}`;
const decryptToken = (value: string, key: string) => value.replace(`${key.slice(0, 4)}:`, "");

const KEY = Buffer.alloc(32, 7).toString("base64");

function setup(overrides: Partial<CheckoutDeps> = {}, row: Record<string, unknown> = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const deps: CheckoutDeps = {
    rpc: async (fn, args) => {
      calls.push({ fn, args });
      if (fn === "checkout_prepare") {
        return { data: [{ link_id: "link-1", amount: 6000, org_id: "org-1", url: null, token_enc: encryptToken("seller-token", KEY), refresh_enc: null, token_expires_at: null, ...row }], error: null };
      }
      return { data: null, error: null };
    },
    decrypt: decryptToken,
    encrypt: encryptToken,
    tokenKey: KEY,
    appId: "app",
    clientSecret: "secret",
    createOrder: vi.fn(async () => ({ id: "order-1", checkout_url: "https://mp.test/pay/1" })),
    refreshTokens: vi.fn(),
    now: () => Date.parse("2026-11-12T12:00:00Z"),
    ...overrides,
  };
  return { deps, calls };
}

describe("public Mercado Pago checkout", () => {
  it("creates the order with the amount from the database and a 30 minute lifetime", async () => {
    const { deps, calls } = setup();
    const outcome = await startCheckout(deps, { bookingId: "b-1", title: "Reserva" });
    expect(outcome).toEqual({ ok: true, url: "https://mp.test/pay/1" });
    expect(deps.createOrder).toHaveBeenCalledWith({ accessToken: "seller-token", linkId: "link-1", amountMinor: 6000, title: "Reserva", expiration: "PT30M" });
    expect(calls.map((c) => c.fn)).toEqual(["checkout_prepare", "checkout_attach"]);
  });

  it("reuses a checkout that already exists", async () => {
    const { deps } = setup({}, { url: "https://mp.test/pay/existing" });
    expect(await startCheckout(deps, { bookingId: "b-1", title: "Reserva" })).toEqual({ ok: true, url: "https://mp.test/pay/existing" });
    expect(deps.createOrder).not.toHaveBeenCalled();
  });

  it("discards the link and frees the dates when the provider fails", async () => {
    const { deps, calls } = setup({ createOrder: vi.fn(async () => { throw new Error("mercadopago_500"); }) });
    expect(await startCheckout(deps, { bookingId: "b-1", title: "Reserva" })).toEqual({ ok: false });
    expect(calls.map((c) => c.fn)).toEqual(["checkout_prepare", "checkout_discard", "checkout_release"]);
  });

  it("does nothing when the database refuses the booking", async () => {
    const { deps } = setup({ rpc: async () => ({ data: null, error: { message: "booking_not_payable", code: "P0001" } }) });
    expect(await startCheckout(deps, { bookingId: "b-1", title: "Reserva" })).toEqual({ ok: false });
    expect(deps.createOrder).not.toHaveBeenCalled();
  });

  it("refreshes a token that is about to expire and stores the new one", async () => {
    const refresh = vi.fn(async () => ({ access_token: "fresh", refresh_token: "r2", expires_in: 15552000 }));
    const { deps, calls } = setup({ refreshTokens: refresh as never }, { refresh_enc: encryptToken("old-refresh", KEY), token_expires_at: "2026-11-14T00:00:00Z" });
    await startCheckout(deps, { bookingId: "b-1", title: "Reserva" });
    expect(refresh).toHaveBeenCalledOnce();
    expect(calls.some((c) => c.fn === "checkout_rotate_tokens")).toBe(true);
    expect(deps.createOrder).toHaveBeenCalledWith(expect.objectContaining({ accessToken: "fresh" }));
  });
});
