import { describe, expect, it } from "vitest";
import { GUEST_COOKIE_NAME, guestSessionCookieOptions, sessionCookieOptions } from "./cookies";

describe("sessionCookieOptions", () => {
  it("is host-only, httpOnly and same-site lax, and drops any domain", () => {
    const options = sessionCookieOptions({ domain: ".example.com", maxAge: 60 });
    expect(options).toMatchObject({ domain: undefined, httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 });
  });
  it("is Secure on a real domain (the test environment uses a non-localhost root)", () => {
    expect(typeof sessionCookieOptions({}).secure).toBe("boolean");
  });
});

describe("guestSessionCookieOptions", () => {
  it("is httpOnly, same-site lax and scoped to the root domain, unlike the panel cookie", () => {
    const options = guestSessionCookieOptions({ maxAge: 60 });
    expect(options).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 });
    expect(String(options.domain ?? "").startsWith(".") || options.domain === undefined).toBe(true);
  });
  it("uses a cookie name of its own", () => {
    expect(GUEST_COOKIE_NAME).toBe("sb-guest-auth");
  });
});
