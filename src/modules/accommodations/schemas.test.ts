import { describe, expect, it } from "vitest";
import { addDays, blockSchema, parsePriceToMinor, seasonSchema, unitTypeSchema } from "./schemas";

describe("parsePriceToMinor", () => {
  it("reads whole pesos and Argentine formats into integer minor units", () => {
    expect(parsePriceToMinor("85000")).toBe(8_500_000);
    expect(parsePriceToMinor("85.000")).toBe(8_500_000);
    expect(parsePriceToMinor("$ 85.000,50")).toBe(8_500_050);
    expect(parsePriceToMinor("1.250.000")).toBe(125_000_000);
    expect(parsePriceToMinor("10,5")).toBe(1_050);
    expect(parsePriceToMinor("0")).toBe(0);
  });
  it("never produces a float or accepts nonsense", () => {
    for (const bad of ["", "abc", "-5", "1,234", "1.5", "12.34.567", "1e5", "99999999999"]) {
      expect(parsePriceToMinor(bad)).toBeNull();
    }
    expect(Number.isInteger(parsePriceToMinor("0,07"))).toBe(true);
    expect(parsePriceToMinor("0,07")).toBe(7);
  });
});

describe("addDays", () => {
  it("moves across months and leap days without time zones", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });
});

describe("schemas", () => {
  const base = { propertyId: crypto.randomUUID(), name: " Cabaña ", kind: "individual", maxGuests: "4", bedrooms: "2", amenities: ["wifi"] };
  it("accepts a valid unit type and trims the name", () => {
    const r = unitTypeSchema.safeParse(base);
    expect(r.success && r.data.name).toBe("Cabaña");
  });
  it("rejects unknown amenities, kinds and absurd capacities", () => {
    expect(unitTypeSchema.safeParse({ ...base, amenities: ["jacuzzi"] }).success).toBe(false);
    expect(unitTypeSchema.safeParse({ ...base, kind: "hotel" }).success).toBe(false);
    expect(unitTypeSchema.safeParse({ ...base, maxGuests: "0" }).success).toBe(false);
  });
  it("never takes an organization id", () => {
    const r = unitTypeSchema.parse({ ...base, organization_id: "evil" });
    expect("organization_id" in r).toBe(false);
  });
  it("requires valid dates in order", () => {
    const id = crypto.randomUUID();
    expect(seasonSchema.safeParse({ unitTypeId: id, name: "Alta", from: "2027-01-01", to: "2027-02-30", price: "1", minNights: "1" }).success).toBe(false);
    expect(seasonSchema.safeParse({ unitTypeId: id, name: "Alta", from: "2027-02-01", to: "2027-01-01", price: "1", minNights: "1" }).success).toBe(false);
    expect(blockSchema.safeParse({ target: `unit:${id}`, from: "2027-01-01", to: "2027-01-01" }).success).toBe(true);
  });
});
