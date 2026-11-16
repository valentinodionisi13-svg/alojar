import { describe, expect, it } from "vitest";
import { guestBookingSchema } from "./booking-schemas";

const base = {
  unitTypeId: "add78c7f-992a-4e1f-9751-6501463f3912",
  checkIn: "2026-12-12",
  checkOut: "2026-12-15",
  guests: "2",
  method: "transfer",
};

describe("guest booking", () => {
  it("accepts a complete booking", () => {
    const r = guestBookingSchema.safeParse(base);
    expect(r.success && r.data.guests).toBe(2);
  });

  it("never carries the guest's own details: they come from the account", () => {
    const r = guestBookingSchema.safeParse({ ...base, name: "Otra Persona", phone: "1155551234", email: "otra@correo.com" });
    expect(r.success && ["name", "phone", "email"].some((k) => k in r.data)).toBe(false);
  });

  it("never carries an organization: unknown fields are dropped", () => {
    const r = guestBookingSchema.safeParse({ ...base, organizationId: "11111111-1111-1111-1111-111111111111" });
    expect(r.success && "organizationId" in r.data).toBe(false);
  });

  it("refuses a checkout before the check-in", () => {
    expect(guestBookingSchema.safeParse({ ...base, checkOut: "2026-12-12" }).success).toBe(false);
  });

  it("refuses a missing number of guests", () => {
    expect(guestBookingSchema.safeParse({ ...base, guests: "0" }).success).toBe(false);
    expect(guestBookingSchema.safeParse({ ...base, guests: "" }).success).toBe(false);
  });

  it("only accepts the two ways to pay", () => {
    expect(guestBookingSchema.safeParse({ ...base, method: "cash" }).success).toBe(false);
    expect(guestBookingSchema.safeParse({ ...base, method: "mercadopago" }).success).toBe(true);
  });
});
