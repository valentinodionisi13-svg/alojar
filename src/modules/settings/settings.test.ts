import { describe, expect, it } from "vitest";
import { organizationSchema } from "./schemas";

describe("organizationSchema", () => {
  it("trims, lowercases and turns empty optionals into null", () => {
    const r = organizationSchema.parse({ name: "  Mi Hotel ", contactName: "", contactEmail: "" });
    expect(r).toEqual({ name: "Mi Hotel", contactName: null, contactEmail: null });
    expect(organizationSchema.parse({ name: "x", contactName: "Ana", contactEmail: " ANA@Hotel.com " }).contactEmail).toBe("ana@hotel.com");
  });
  it("requires a name and a valid contact email when given", () => {
    expect(organizationSchema.safeParse({ name: "  ", contactName: "", contactEmail: "" }).success).toBe(false);
    expect(organizationSchema.safeParse({ name: "x", contactName: "", contactEmail: "nope" }).success).toBe(false);
  });
});
