import { z } from "zod";

export const inviteSchema = z
  .object({
    email: z.string().trim().toLowerCase().pipe(z.email({ error: "invalidEmail" })),
    roleId: z.uuid({ error: "roleRequired" }),
    allProperties: z.boolean(),
    propertyIds: z.array(z.uuid()).max(200),
  })
  .refine((v) => v.allProperties || v.propertyIds.length > 0, { path: ["propertyIds"], error: "propertiesRequired" });

export const memberRoleSchema = z.object({ membershipId: z.uuid(), roleId: z.uuid() });
export const memberStatusSchema = z.object({ membershipId: z.uuid(), status: z.enum(["active", "disabled"]) });

export const accessSchema = z
  .object({
    membershipId: z.uuid(),
    allProperties: z.boolean(),
    propertyIds: z.array(z.uuid()).max(200),
  })
  .refine((v) => v.allProperties || v.propertyIds.length > 0, { path: ["propertyIds"], error: "propertiesRequired" });

export type AccessState = { error?: string; saved?: boolean };

export type InviteFieldErrors = Partial<Record<"email" | "roleId" | "propertyIds", string>>;
export type InviteState = { error?: string; fieldErrors?: InviteFieldErrors; link?: string };
