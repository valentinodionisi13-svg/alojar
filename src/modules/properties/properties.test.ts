import { describe, expect, it } from "vitest";
import { createPropertySchema, isValidSlug, setStatusSchema, slugify } from "./schemas";

describe("slugify", () => {
  it("removes accents, spaces and symbols", () => {
    expect(slugify("Cabañas del Lago")).toBe("cabanas-del-lago");
    expect(slugify("  Hotel  Ñandú & Spa!! ")).toBe("hotel-nandu-spa");
  });
  it("caps the length without a trailing hyphen", () => {
    const slug = slugify("a".repeat(48) + " b c d");
    expect(slug.length).toBeLessThanOrEqual(50);
    expect(slug.endsWith("-")).toBe(false);
  });
  it("produces slugs the database accepts, or flags the ones it cannot", () => {
    expect(isValidSlug(slugify("Los Pinos"))).toBe(true);
    expect(isValidSlug(slugify("!!"))).toBe(false);
    expect(isValidSlug(slugify("A"))).toBe(false);
  });
});

describe("schemas", () => {
  it("trims the name and restricts the currency", () => {
    const ok = createPropertySchema.safeParse({ name: "  Los Pinos ", currency: "ARS" });
    expect(ok.success && ok.data.name).toBe("Los Pinos");
    expect(createPropertySchema.safeParse({ name: "x", currency: "XYZ" }).success).toBe(false);
    expect(createPropertySchema.safeParse({ name: "   ", currency: "ARS" }).success).toBe(false);
  });
  it("never accepts an organization id from the form", () => {
    const parsed = createPropertySchema.parse({ name: "Los Pinos", currency: "ARS", organization_id: "evil" });
    expect("organization_id" in parsed).toBe(false);
  });
  it("requires a uuid and a known status to change status", () => {
    expect(setStatusSchema.safeParse({ propertyId: "nope", status: "active" }).success).toBe(false);
    expect(setStatusSchema.safeParse({ propertyId: crypto.randomUUID(), status: "deleted" }).success).toBe(false);
  });
});
