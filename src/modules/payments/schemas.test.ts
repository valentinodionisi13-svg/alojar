import { describe, expect, it } from "vitest";
import { depositMinor, recordPaymentSchema, reversePaymentSchema } from "./schemas";

const id = "11111111-1111-4111-8111-111111111111";

describe("depositMinor", () => {
  it("takes a percentage of the total in whole minor units", () => {
    expect(depositMinor(1_500_000, 30)).toBe(450_000);
    expect(depositMinor(100_001, 30)).toBe(30_000); // rounds down, never invents a cent
    expect(depositMinor(500_000, 0)).toBe(0);
    expect(depositMinor(500_000, 100)).toBe(500_000);
  });
});

describe("recordPaymentSchema", () => {
  it("accepts an amount typed by a person and a known method", () => {
    expect(recordPaymentSchema.safeParse({ bookingId: id, amount: "85.000,50", method: "cash" }).success).toBe(true);
  });
  it("rejects unknown methods and empty amounts", () => {
    expect(recordPaymentSchema.safeParse({ bookingId: id, amount: "100", method: "bitcoin" }).success).toBe(false);
    expect(recordPaymentSchema.safeParse({ bookingId: id, amount: "  ", method: "cash" }).success).toBe(false);
  });
  it("never accepts an organization id from the client", () => {
    const r = recordPaymentSchema.safeParse({ bookingId: id, amount: "1", method: "card", organizationId: id });
    expect(r.success && "organizationId" in r.data).toBe(false);
  });
});

describe("reversePaymentSchema", () => {
  it("needs a payment id and limits the reason", () => {
    expect(reversePaymentSchema.safeParse({ id }).success).toBe(true);
    expect(reversePaymentSchema.safeParse({ id: "x" }).success).toBe(false);
    expect(reversePaymentSchema.safeParse({ id, reference: "x".repeat(201) }).success).toBe(false);
  });
});
