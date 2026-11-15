import { describe, expect, it } from "vitest";
import { firstRow, minorToInput, needsAttention, sortByAttention, todayInArgentina } from "./billing";
import { recordPaymentSchema, reversePaymentSchema, saveNotesSchema } from "./schemas";

const id = () => crypto.randomUUID();

describe("sortByAttention", () => {
  it("puts overdue first, then unpaid, trial, paid and inactive, ordering names inside each group", () => {
    const rows = [
      { name: "Zeta", payment_state: "paid" as const },
      { name: "Beta", payment_state: "overdue" as const },
      { name: "Alfa", payment_state: "paid" as const },
      { name: "Gama", payment_state: "unpaid" as const },
      { name: "Delta", payment_state: "inactive" as const },
      { name: "Eps", payment_state: "trial" as const },
    ];
    expect(sortByAttention(rows).map((r) => r.name)).toEqual(["Beta", "Gama", "Eps", "Alfa", "Zeta", "Delta"]);
  });
  it("does not change the original list", () => {
    const rows = [{ name: "B", payment_state: "paid" as const }, { name: "A", payment_state: "overdue" as const }];
    sortByAttention(rows);
    expect(rows[0].name).toBe("B");
  });
});

describe("billing helpers", () => {
  it("flags only overdue and unpaid organizations", () => {
    expect(needsAttention("overdue")).toBe(true);
    expect(needsAttention("unpaid")).toBe(true);
    for (const s of ["paid", "trial", "inactive"] as const) expect(needsAttention(s)).toBe(false);
  });
  it("reads the first row of a table result and nothing from an empty one", () => {
    expect(firstRow<{ a: number }>([{ a: 1 }, { a: 2 }])).toEqual({ a: 1 });
    expect(firstRow([])).toBeNull();
    expect(firstRow(null)).toBeNull();
  });
  it("shows a plan price as whole pesos for the payment form", () => {
    expect(minorToInput(5000000)).toBe("50000");
    expect(minorToInput(0)).toBe("");
    expect(minorToInput(null)).toBe("");
  });
  it("uses the Argentine calendar day, not the UTC one", () => {
    // 01:30 UTC on the 15th is still the 14th in Buenos Aires (UTC-3).
    expect(todayInArgentina(new Date("2026-11-15T01:30:00Z"))).toBe("2026-11-14");
    expect(todayInArgentina(new Date("2026-11-15T12:00:00Z"))).toBe("2026-11-15");
  });
});

describe("record payment schema", () => {
  const base = { organizationId: id(), paidAt: "2026-11-14", method: "transfer" };
  it("turns pesos into minor units, with or without thousands dots", () => {
    expect(recordPaymentSchema.parse({ ...base, amountMinor: "50000" }).amountMinor).toBe(5000000);
    expect(recordPaymentSchema.parse({ ...base, amountMinor: "150.000" }).amountMinor).toBe(15000000);
    expect(recordPaymentSchema.parse({ ...base, amountMinor: " 70 000 " }).amountMinor).toBe(7000000);
  });
  it("rejects zero, negative, decimals, text and absurd amounts", () => {
    for (const bad of ["0", "-5", "50,5", "50000.5x", "abc", "", "12345678901"]) {
      expect(recordPaymentSchema.safeParse({ ...base, amountMinor: bad }).success).toBe(false);
    }
  });
  it("accepts only known methods and well-formed dates", () => {
    expect(recordPaymentSchema.safeParse({ ...base, amountMinor: "100", method: "bitcoin" }).success).toBe(false);
    expect(recordPaymentSchema.safeParse({ ...base, amountMinor: "100", paidAt: "14/11/2026" }).success).toBe(false);
    for (const method of ["transfer", "cash", "mercadopago", "other"]) {
      expect(recordPaymentSchema.safeParse({ ...base, amountMinor: "100", method }).success).toBe(true);
    }
  });
  it("ignores any note sent along: payments carry no free text", () => {
    expect(recordPaymentSchema.parse({ ...base, amountMinor: "100", notes: "secreto" })).not.toHaveProperty("notes");
  });
});

describe("notes schema", () => {
  it("accepts up to 2000 characters and stores an empty note as null", () => {
    expect(saveNotesSchema.parse({ organizationId: id(), notes: "" }).notes).toBeNull();
    expect(saveNotesSchema.safeParse({ organizationId: id(), notes: "x".repeat(2000) }).success).toBe(true);
    expect(saveNotesSchema.safeParse({ organizationId: id(), notes: "x".repeat(2001) }).success).toBe(false);
    expect(saveNotesSchema.safeParse({ organizationId: "nope", notes: "" }).success).toBe(false);
  });
});

describe("reverse payment schema", () => {
  const uuid = () => crypto.randomUUID();
  it("needs an organization and a payment id", () => {
    expect(reversePaymentSchema.safeParse({ organizationId: uuid(), paymentId: uuid() }).success).toBe(true);
    expect(reversePaymentSchema.safeParse({ organizationId: uuid(), paymentId: "nope" }).success).toBe(false);
    expect(reversePaymentSchema.safeParse({ organizationId: uuid() }).success).toBe(false);
  });
});
