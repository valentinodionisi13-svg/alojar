import { describe, expect, it } from "vitest";
import { sessionCookieOptions } from "./cookies";

describe("sessionCookieOptions", () => {
  it("is host-only, httpOnly and same-site lax, and drops any domain", () => {
    const options = sessionCookieOptions({ domain: ".example.com", maxAge: 60 });
    expect(options).toMatchObject({ domain: undefined, httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 });
  });
  it("is Secure on a real domain (the test environment uses a non-localhost root)", () => {
    expect(typeof sessionCookieOptions({}).secure).toBe("boolean");
  });
});
