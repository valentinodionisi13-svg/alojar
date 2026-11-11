import { describe, expect, it } from "vitest";
import { inviteSchema, memberRoleSchema, memberStatusSchema } from "./schemas";

const id = () => crypto.randomUUID();

describe("inviteSchema", () => {
  it("accepts all-properties or a list of properties", () => {
    expect(inviteSchema.safeParse({ email: "A@b.co", roleId: id(), allProperties: true, propertyIds: [] }).success).toBe(true);
    expect(inviteSchema.safeParse({ email: "a@b.co", roleId: id(), allProperties: false, propertyIds: [id()] }).success).toBe(true);
  });
  it("needs at least one property unless access is for all", () => {
    expect(inviteSchema.safeParse({ email: "a@b.co", roleId: id(), allProperties: false, propertyIds: [] }).success).toBe(false);
  });
  it("normalizes email and rejects bad input", () => {
    const ok = inviteSchema.parse({ email: " Ana@B.CO ", roleId: id(), allProperties: true, propertyIds: [] });
    expect(ok.email).toBe("ana@b.co");
    expect(inviteSchema.safeParse({ email: "nope", roleId: id(), allProperties: true, propertyIds: [] }).success).toBe(false);
    expect(inviteSchema.safeParse({ email: "a@b.co", roleId: "x", allProperties: true, propertyIds: [] }).success).toBe(false);
  });
  it("ignores an organization id sent by the client", () => {
    const parsed = inviteSchema.parse({ email: "a@b.co", roleId: id(), allProperties: true, propertyIds: [], organization_id: "evil" });
    expect("organization_id" in parsed).toBe(false);
  });
});

describe("member change schemas", () => {
  it("require uuids and a known status", () => {
    expect(memberRoleSchema.safeParse({ membershipId: id(), roleId: id() }).success).toBe(true);
    expect(memberRoleSchema.safeParse({ membershipId: "1", roleId: id() }).success).toBe(false);
    expect(memberStatusSchema.safeParse({ membershipId: id(), status: "deleted" }).success).toBe(false);
  });
});

import { accessSchema } from "./schemas";

describe("accessSchema", () => {
  it("needs a property unless access is for all", () => {
    expect(accessSchema.safeParse({ membershipId: id(), allProperties: false, propertyIds: [] }).success).toBe(false);
    expect(accessSchema.safeParse({ membershipId: id(), allProperties: true, propertyIds: [] }).success).toBe(true);
    expect(accessSchema.safeParse({ membershipId: id(), allProperties: false, propertyIds: [id()] }).success).toBe(true);
  });
});
