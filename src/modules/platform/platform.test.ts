import { describe, expect, it } from "vitest";
import { changePlanSchema, createOrganizationSchema, inviteOwnerSchema, organizationStatusSchema } from "./schemas";

const id = () => crypto.randomUUID();

describe("platform schemas", () => {
  it("creates an organization from a name and a plan code", () => {
    const r = createOrganizationSchema.parse({ name: " Cabañas del Sur ", planCode: "starter", contactName: "", contactEmail: "" });
    expect(r).toEqual({ name: "Cabañas del Sur", planCode: "starter", contactName: null, contactEmail: null });
  });
  it("rejects an empty name, a malformed plan code and a bad contact email", () => {
    expect(createOrganizationSchema.safeParse({ name: " ", planCode: "starter", contactName: "", contactEmail: "" }).success).toBe(false);
    expect(createOrganizationSchema.safeParse({ name: "x", planCode: "DROP TABLE", contactName: "", contactEmail: "" }).success).toBe(false);
    expect(createOrganizationSchema.safeParse({ name: "x", planCode: "starter", contactName: "", contactEmail: "nope" }).success).toBe(false);
  });
  it("accepts only the three known statuses", () => {
    for (const status of ["active", "suspended", "deactivated"]) {
      expect(organizationStatusSchema.safeParse({ organizationId: id(), status }).success).toBe(true);
    }
    expect(organizationStatusSchema.safeParse({ organizationId: id(), status: "deleted" }).success).toBe(false);
    expect(organizationStatusSchema.safeParse({ organizationId: "nope", status: "active" }).success).toBe(false);
  });
  it("needs uuids to change a plan and a valid email to invite an owner", () => {
    expect(changePlanSchema.safeParse({ organizationId: id(), planId: id() }).success).toBe(true);
    expect(changePlanSchema.safeParse({ organizationId: id(), planId: "starter" }).success).toBe(false);
    expect(inviteOwnerSchema.parse({ organizationId: id(), email: " A@B.co " }).email).toBe("a@b.co");
    expect(inviteOwnerSchema.safeParse({ organizationId: id(), email: "x" }).success).toBe(false);
  });
});
