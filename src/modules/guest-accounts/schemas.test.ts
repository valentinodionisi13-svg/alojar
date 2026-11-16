import { describe, expect, it } from "vitest";
import { loginSchema, profileSchema, registerSchema, resetSchema, safePath, verifySchema } from "./schemas";

const valid = { firstName: "Ana", lastName: "Gómez", phone: "11 5555-1234", email: " ANA@Correo.com ", password: "una-clave-larga" };

describe("registerSchema", () => {
  it("normalizes the email and the phone", () => {
    const r = registerSchema.safeParse(valid);
    expect(r.success && r.data.email).toBe("ana@correo.com");
    expect(r.success && r.data.phone).toBe("1155551234");
  });
  it("asks for a long password", () => {
    expect(registerSchema.safeParse({ ...valid, password: "corta" }).success).toBe(false);
  });
  it("refuses a missing name or a bad phone", () => {
    expect(registerSchema.safeParse({ ...valid, firstName: " " }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, phone: "abc" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...valid, phone: "123" }).success).toBe(false);
  });
  it("never reads an organization from the input", () => {
    const r = registerSchema.safeParse({ ...valid, organization_id: "x" });
    expect(r.success && "organization_id" in r.data).toBe(false);
  });
});

describe("other schemas", () => {
  it("accepts a code of six to ten digits only", () => {
    expect(verifySchema.safeParse({ email: "a@b.co", code: "123456" }).success).toBe(true);
    expect(verifySchema.safeParse({ email: "a@b.co", code: "12345678" }).success).toBe(true);
    expect(verifySchema.safeParse({ email: "a@b.co", code: "12 34" }).success).toBe(false);
    expect(verifySchema.safeParse({ email: "a@b.co", code: "abcdef" }).success).toBe(false);
  });
  it("login needs an email and a password", () => {
    expect(loginSchema.safeParse({ email: "a@b.co", password: "" }).success).toBe(false);
    expect(loginSchema.safeParse({ email: "no-email", password: "x" }).success).toBe(false);
  });
  it("reset needs the code and a long new password", () => {
    expect(resetSchema.safeParse({ email: "a@b.co", code: "123456", password: "corta" }).success).toBe(false);
    expect(resetSchema.safeParse({ email: "a@b.co", code: "123456", password: "una-clave-larga" }).success).toBe(true);
  });
  it("profile keeps the same name and phone rules", () => {
    expect(profileSchema.safeParse({ firstName: "Ana", lastName: "G", phone: "+54 9 11 5555 1234" }).success).toBe(true);
    expect(profileSchema.safeParse({ firstName: "", lastName: "G", phone: "1155551234" }).success).toBe(false);
  });
});

describe("safePath", () => {
  it("accepts same-site paths and rejects everything else", () => {
    expect(safePath("/reservar?tipo=1")).toBe("/reservar?tipo=1");
    for (const bad of ["//evil.com", "https://evil.com", "/a\\b", "x", 5, null, undefined]) expect(safePath(bad)).toBe("/");
    expect(safePath("/" + "a".repeat(400))).toBe("/");
  });
});
