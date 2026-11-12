import { describe, expect, it } from "vitest";
import { confirmTransferSchema, depositMinor, paymentSettingsSchema, recordPaymentSchema, reversePaymentSchema } from "./schemas";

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

describe("confirmTransferSchema", () => {
  it("needs a booking and an amount", () => {
    expect(confirmTransferSchema.safeParse({ bookingId: id, amount: "16.200" }).success).toBe(true);
    expect(confirmTransferSchema.safeParse({ bookingId: id, amount: "" }).success).toBe(false);
    expect(confirmTransferSchema.safeParse({ bookingId: "x", amount: "1" }).success).toBe(false);
  });
});

describe("paymentSettingsSchema", () => {
  const base = { acceptMercadoPago: true, acceptTransfer: false, alias: "", whatsapp: "", chargeMode: "deposit", holdHours: 24 };
  it("accepts Mercado Pago alone", () => {
    expect(paymentSettingsSchema.safeParse(base).success).toBe(true);
  });
  it("needs an alias and a WhatsApp number to accept transfers", () => {
    expect(paymentSettingsSchema.safeParse({ ...base, acceptTransfer: true }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ ...base, acceptTransfer: true, alias: "arroyo.cabanas", whatsapp: "+54 9 11 5555-0000" }).success).toBe(true);
  });
  it("keeps only the digits of the WhatsApp number", () => {
    const r = paymentSettingsSchema.safeParse({ ...base, acceptTransfer: true, alias: "arroyo.cabanas", whatsapp: "+54 9 11 5555-0000" });
    expect(r.success && r.data.whatsapp).toBe("5491155550000");
  });
  it("refuses a malformed alias, an unknown charge mode and a wrong hold time", () => {
    expect(paymentSettingsSchema.safeParse({ ...base, alias: "mi alias!" }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ ...base, alias: "corto" }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ ...base, chargeMode: "half" }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ ...base, holdHours: 0 }).success).toBe(false);
    expect(paymentSettingsSchema.safeParse({ ...base, holdHours: 169 }).success).toBe(false);
  });
});
