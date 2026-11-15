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

export const paymentMethods = ["transfer", "cash", "mercadopago", "other"] as const;

/** Whole pesos typed by the owner ("50000" or "50.000") become minor units; decimals are not accepted. */
const pesos = z
  .string().trim()
  .transform((v) => v.replace(/[.\s]/g, ""))
  .pipe(z.string().regex(/^[1-9]\d{0,9}$/, { error: "amountInvalid" }))
  .transform((v) => Number(v) * 100);

export const recordPaymentSchema = z.object({
  organizationId: z.uuid(),
  amountMinor: pesos,
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "dateInvalid" }),
  method: z.enum(paymentMethods, { error: "methodInvalid" }),
});

export const reversePaymentSchema = z.object({
  organizationId: z.uuid(),
  paymentId: z.uuid(),
});

export const saveNotesSchema = z.object({
  organizationId: z.uuid(),
  notes: z.string().trim().max(2000, { error: "notesLong" }).transform((v) => (v === "" ? null : v)),
});

export type PaymentFormState = { error?: string; fieldErrors?: Partial<Record<"amount" | "paidAt" | "method", string>> };
export type NotesFormState = { error?: string; saved?: boolean };
export type OrgFormState = { error?: string; fieldErrors?: Partial<Record<"name" | "planCode" | "contactName" | "contactEmail", string>> };
export type InviteOwnerState = { error?: string; fieldErrors?: { email?: string }; link?: string };
