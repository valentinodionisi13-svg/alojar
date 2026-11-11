import { describe, expect, it } from "vitest";
import { bookingSchema, cancelSchema, statusSchema, stayQuerySchema } from "./schemas";

const id = "11111111-1111-4111-8111-111111111111";
const base = { unitTypeId: id, from: "2027-01-10", to: "2027-01-13", guests: "2", name: "Ana Perez", phone: "1155550001" };

describe("stayQuerySchema", () => {
  it("accepts a valid stay and coerces the guests", () => {
    const r = stayQuerySchema.safeParse({ unitTypeId: id, from: "2027-01-10", to: "2027-01-11", guests: "3" });
    expect(r.success && r.data.guests).toBe(3);
  });
  it("rejects check-out on or before check-in", () => {
    expect(stayQuerySchema.safeParse({ unitTypeId: id, from: "2027-01-10", to: "2027-01-10", guests: 1 }).success).toBe(false);
    expect(stayQuerySchema.safeParse({ unitTypeId: id, from: "2027-01-10", to: "2027-01-09", guests: 1 }).success).toBe(false);
  });
  it("rejects impossible dates and bad guest counts", () => {
    expect(stayQuerySchema.safeParse({ unitTypeId: id, from: "2027-02-30", to: "2027-03-02", guests: 1 }).success).toBe(false);
    expect(stayQuerySchema.safeParse({ unitTypeId: id, from: "2027-01-10", to: "2027-01-11", guests: 0 }).success).toBe(false);
    expect(stayQuerySchema.safeParse({ unitTypeId: id, from: "2027-01-10", to: "2027-01-11", guests: 51 }).success).toBe(false);
  });
});

describe("bookingSchema", () => {
  it("accepts name and phone with no email", () => {
    expect(bookingSchema.safeParse({ ...base, email: "" }).success).toBe(true);
  });
  it("lower-cases a valid email", () => {
    const r = bookingSchema.safeParse({ ...base, email: "ANA@Example.com" });
    expect(r.success && r.data.email).toBe("ana@example.com");
  });
  it("rejects a malformed email", () => {
    expect(bookingSchema.safeParse({ ...base, email: "nope" }).success).toBe(false);
  });
  it("requires a name and a phone", () => {
    expect(bookingSchema.safeParse({ ...base, name: "  " }).success).toBe(false);
    expect(bookingSchema.safeParse({ ...base, phone: "12" }).success).toBe(false);
  });
  it("never accepts an organization id from the client", () => {
    const r = bookingSchema.safeParse({ ...base, organizationId: id });
    expect(r.success && "organizationId" in r.data).toBe(false);
  });
  it("accepts an empty unit (any free one) or a uuid, nothing else", () => {
    expect(bookingSchema.safeParse({ ...base, unitId: "" }).success).toBe(true);
    expect(bookingSchema.safeParse({ ...base, unitId: id }).success).toBe(true);
    expect(bookingSchema.safeParse({ ...base, unitId: "abc" }).success).toBe(false);
  });
  it("limits the notes", () => {
    expect(bookingSchema.safeParse({ ...base, notes: "x".repeat(1001) }).success).toBe(false);
  });
});

describe("statusSchema and cancelSchema", () => {
  it("only allows moving forward to checked_in or checked_out", () => {
    expect(statusSchema.safeParse({ id, status: "checked_in" }).success).toBe(true);
    expect(statusSchema.safeParse({ id, status: "checked_out" }).success).toBe(true);
    expect(statusSchema.safeParse({ id, status: "cancelled" }).success).toBe(false);
    expect(statusSchema.safeParse({ id, status: "confirmed" }).success).toBe(false);
  });
  it("limits the cancellation reason", () => {
    expect(cancelSchema.safeParse({ id, reason: "x".repeat(201) }).success).toBe(false);
    expect(cancelSchema.safeParse({ id }).success).toBe(true);
  });
});
