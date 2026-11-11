import { describe, expect, it } from "vitest";
import { buildLogEntry } from "./logger";

describe("logger privacy", () => {
  it("drops every field that is not on the allow-list", () => {
    const entry = buildLogEntry("info", {
      event: "booking.created",
      // @ts-expect-error not a loggable field
      guestName: "Juan Perez", email: "juan@example.com", amount: 150000, phone: "+54 11 5555 5555",
    });
    expect(Object.keys(entry).sort()).toEqual(["event", "level", "time"]);
  });
  it("redacts personal data smuggled into an allowed field", () => {
    const entry = buildLogEntry("error", {
      event: "juan@example.com",
      code: "DNI 30123456",
      entityType: "x".repeat(200),
    });
    expect(entry.event).toBe("[redacted]");
    expect(entry.code).toBe("[redacted]");
    expect(entry.entityType).toBe("[redacted]");
  });
  it("keeps identifiers and technical values", () => {
    const id = "3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90";
    const entry = buildLogEntry("warn", { event: "plan.limit", organizationId: id, reference: "AB12CD34EF56", durationMs: 12 });
    expect(entry).toMatchObject({ level: "warn", organizationId: id, reference: "AB12CD34EF56", durationMs: 12 });
  });
});
