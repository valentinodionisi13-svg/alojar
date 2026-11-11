import { z } from "zod";

const optional = z.string().trim().max(120, { error: "contactLong" }).transform((v) => (v === "" ? null : v));

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(1, { error: "nameRequired" }).max(120, { error: "nameLong" }),
  planCode: z.string().trim().regex(/^[a-z][a-z0-9_]*$/, { error: "planRequired" }),
  contactName: optional,
  contactEmail: z
    .string().trim().toLowerCase().max(200)
    .transform((v) => (v === "" ? null : v))
    .pipe(z.email({ error: "invalidEmail" }).nullable()),
});

export const organizationStatusSchema = z.object({
  organizationId: z.uuid(),
  status: z.enum(["active", "suspended", "deactivated"]),
});

export const changePlanSchema = z.object({ organizationId: z.uuid(), planId: z.uuid() });

export const inviteOwnerSchema = z.object({
  organizationId: z.uuid(),
  email: z.string().trim().toLowerCase().pipe(z.email({ error: "invalidEmail" })),
});

export type OrgFormState = { error?: string; fieldErrors?: Partial<Record<"name" | "planCode" | "contactName" | "contactEmail", string>> };
export type InviteOwnerState = { error?: string; fieldErrors?: { email?: string }; link?: string };
