import { describe, expect, it } from "vitest";
import { codeSchema, invitationTokenSchema, loginSchema, signUpSchema } from "./schemas";
import { safeNext, withNext } from "./redirect";

describe("safeNext", () => {
  it("keeps same-site relative paths", () => {
    expect(safeNext("/reservas")).toBe("/reservas");
    expect(safeNext("/auth/invitation/abc?x=1")).toBe("/auth/invitation/abc?x=1");
  });
  it.each(["https://evil.test", "//evil.test", "/\\evil.test", "javascript:alert(1)", "", null, undefined, 42])(
    "rejects %s",
    (value) => expect(safeNext(value)).toBe("/"),
  );
  it("rejects very long values", () => expect(safeNext("/" + "a".repeat(300))).toBe("/"));
  it("builds a login link that keeps the destination", () => {
    expect(withNext("/auth/mfa", "/")).toBe("/auth/mfa");
    expect(withNext("/auth/mfa", "/a b")).toBe("/auth/mfa?next=%2Fa%20b");
  });
});

describe("schemas", () => {
  it("normalizes the email", () => {
    const r = loginSchema.safeParse({ email: "  Ana@Example.COM ", password: "x" });
    expect(r.success && r.data.email).toBe("ana@example.com");
  });
  it("rejects a bad email and an empty password", () => {
    expect(loginSchema.safeParse({ email: "nope", password: "x" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
  });
  it("requires 10+ characters on sign-up", () => {
    expect(signUpSchema.safeParse({ email: "a@b.co", password: "corta" }).success).toBe(false);
    expect(signUpSchema.safeParse({ email: "a@b.co", password: "una-clave-larga" }).success).toBe(true);
  });
  it("accepts only 6-digit codes", () => {
    expect(codeSchema.safeParse({ code: "123456" }).success).toBe(true);
    for (const code of ["12345", "1234567", "abcdef", "12 456", ""]) {
      expect(codeSchema.safeParse({ code }).success).toBe(false);
    }
  });
  it("accepts only url-safe invitation tokens", () => {
    expect(invitationTokenSchema.safeParse("Abc_123-Abc_123-Abc_123-xyz").success).toBe(true);
    expect(invitationTokenSchema.safeParse("../../etc/passwd").success).toBe(false);
    expect(invitationTokenSchema.safeParse("short").success).toBe(false);
  });
});
