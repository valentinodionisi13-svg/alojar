import { describe, expect, it } from "vitest";
import { DEFAULT_SECTIONS, defaultContent, readContent, siteContentSchema, siteSchema, subdomainSchema, suggestSubdomain } from "./schemas";

const id = "11111111-1111-4111-8111-111111111111";
const valid = () => ({ propertyId: id, subdomain: "cabanas-del-arroyo", template: "cabanas", published: false, content: defaultContent() });

describe("subdomainSchema", () => {
  it("accepts lowercase letters, numbers and hyphens", () => {
    expect(subdomainSchema.safeParse("cabanas-del-arroyo").success).toBe(true);
    expect(subdomainSchema.safeParse("  Hostel-La-Posta ").success).toBe(true);
  });
  it("refuses bad shapes and the names the platform keeps", () => {
    for (const bad of ["a", "-casa", "casa-", "con espacio", "ñandú", "x".repeat(51), "app", "admin", "www", "login"]) {
      expect(subdomainSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("siteSchema", () => {
  it("accepts a complete site", () => {
    expect(siteSchema.safeParse(valid()).success).toBe(true);
  });
  it("refuses an unknown template and an unknown font", () => {
    expect(siteSchema.safeParse({ ...valid(), template: "custom-code" }).success).toBe(false);
    expect(siteSchema.safeParse({ ...valid(), content: { ...defaultContent(), fontPair: "comic" } }).success).toBe(false);
  });
  it("never accepts an organization id from the client", () => {
    const r = siteSchema.safeParse({ ...valid(), organizationId: id });
    expect(r.success && "organizationId" in r.data).toBe(false);
  });
});

describe("siteContentSchema", () => {
  it("needs a six-digit hex color", () => {
    expect(siteContentSchema.safeParse({ ...defaultContent(), accent: "#2f6f62" }).success).toBe(true);
    expect(siteContentSchema.safeParse({ ...defaultContent(), accent: "red" }).success).toBe(false);
    expect(siteContentSchema.safeParse({ ...defaultContent(), accent: "#fff" }).success).toBe(false);
  });
  it("needs every section exactly once", () => {
    const missing = DEFAULT_SECTIONS.slice(1);
    const repeated = [...DEFAULT_SECTIONS.slice(1), DEFAULT_SECTIONS[1]];
    expect(siteContentSchema.safeParse({ ...defaultContent(), sections: missing }).success).toBe(false);
    expect(siteContentSchema.safeParse({ ...defaultContent(), sections: repeated }).success).toBe(false);
  });
  it("limits the texts", () => {
    expect(siteContentSchema.safeParse({ ...defaultContent(), heroTitle: "x".repeat(81) }).success).toBe(false);
    expect(siteContentSchema.safeParse({ ...defaultContent(), about: "x".repeat(1001) }).success).toBe(false);
  });
  it("keeps only the digits of a WhatsApp number and refuses short ones", () => {
    const ok = siteContentSchema.safeParse({ ...defaultContent(), contact: { ...defaultContent().contact, whatsapp: "+54 9 11 5555-0000" } });
    expect(ok.success && ok.data.contact.whatsapp).toBe("5491155550000");
    expect(siteContentSchema.safeParse({ ...defaultContent(), contact: { ...defaultContent().contact, whatsapp: "123" } }).success).toBe(false);
  });
  it("has no field that could carry code", () => {
    const r = siteContentSchema.safeParse({ ...defaultContent(), script: "<script>alert(1)</script>" });
    expect(r.success && "script" in r.data).toBe(false);
  });
});

describe("readContent", () => {
  it("falls back to the defaults when the stored value is not valid", () => {
    expect(readContent({ accent: 5 })).toEqual(defaultContent());
    expect(readContent(null)).toEqual(defaultContent());
  });
  it("reads back what was saved", () => {
    const saved = { ...defaultContent(), heroTitle: "Hola" };
    expect(readContent(saved).heroTitle).toBe("Hola");
  });
});

describe("suggestSubdomain", () => {
  it("turns a property slug into a valid subdomain or nothing", () => {
    expect(suggestSubdomain("cabanas-del-arroyo")).toBe("cabanas-del-arroyo");
    expect(suggestSubdomain("app")).toBe("");
  });
});
