import { describe, expect, it } from "vitest";
import { AppError, fromDatabaseError } from "./errors";

describe("errors", () => {
  it("gives every error a support reference without personal data", () => {
    const error = new AppError("forbidden");
    expect(error.reference).toMatch(/^[0-9A-F]{12}$/);
  });
  it("maps database errors raised by our SQL", () => {
    expect(fromDatabaseError({ code: "P0001", message: "plan_limit_reached:max_users" })).toMatchObject({ code: "plan_limit_reached", details: { limit: "max_users" } });
    expect(fromDatabaseError({ code: "42501", message: "mfa_reauthentication_required" }).code).toBe("mfa_required");
    expect(fromDatabaseError({ code: "42501", message: "new row violates row-level security policy" }).code).toBe("forbidden");
    expect(fromDatabaseError({ code: "23505", message: "duplicate key" }).code).toBe("conflict");
    expect(fromDatabaseError({ message: "boom" }).code).toBe("internal");
  });
});
