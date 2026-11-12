import { z } from "zod";

export const METHODS = ["cash", "transfer", "card", "other"] as const;
/** Methods a person can record by hand. Mercado Pago entries only come from the provider. */
export type PaymentMethod = (typeof METHODS)[number] | "mercadopago";

export const recordPaymentSchema = z.object({
  bookingId: z.uuid(),
  amount: z.string().trim().min(1, { error: "amountInvalid" }),
  method: z.enum(METHODS, { error: "methodInvalid" }),
  reference: z.string().trim().max(200, { error: "referenceLong" }).optional(),
});

export const reversePaymentSchema = z.object({
  id: z.uuid(),
  reference: z.string().trim().max(200, { error: "referenceLong" }).optional(),
});

export const paymentLinkSchema = z.object({
  bookingId: z.uuid(),
  amount: z.string().trim().min(1, { error: "amountInvalid" }),
});

export const confirmTransferSchema = z.object({
  bookingId: z.uuid(),
  amount: z.string().trim().min(1, { error: "amountInvalid" }),
  reference: z.string().trim().max(200, { error: "referenceLong" }).optional(),
});

export const CHARGE_MODES = ["deposit", "full"] as const;
const ALIAS = /^[A-Za-z0-9._-]{6,20}$/;

/** How an organization charges guests on its public sites. Transfer needs an alias and a WhatsApp number. */
export const paymentSettingsSchema = z
  .object({
    acceptMercadoPago: z.boolean(),
    acceptTransfer: z.boolean(),
    alias: z.string().trim().max(40, { error: "aliasInvalid" }).optional(),
    whatsapp: z
      .string()
      .trim()
      .max(40, { error: "whatsappInvalid" })
      .transform((v) => v.replace(/\D/g, ""))
      .optional(),
    chargeMode: z.enum(CHARGE_MODES, { error: "chargeModeInvalid" }),
    holdHours: z.coerce.number({ error: "holdHoursInvalid" }).int({ error: "holdHoursInvalid" }).min(1, { error: "holdHoursInvalid" }).max(168, { error: "holdHoursInvalid" }),
  })
  .superRefine((v, ctx) => {
    if (v.alias && !ALIAS.test(v.alias)) ctx.addIssue({ code: "custom", path: ["alias"], message: "aliasInvalid" });
    if (v.whatsapp && !/^\d{8,15}$/.test(v.whatsapp)) ctx.addIssue({ code: "custom", path: ["whatsapp"], message: "whatsappInvalid" });
    if (v.acceptTransfer) {
      if (!v.alias) ctx.addIssue({ code: "custom", path: ["alias"], message: "aliasRequired" });
      if (!v.whatsapp) ctx.addIssue({ code: "custom", path: ["whatsapp"], message: "whatsappRequired" });
    }
  });

export type FormState = { error?: string; fieldErrors?: Record<string, string>; done?: boolean };

/** Deposit in minor units: percentage of the total, rounded down to whole minor units. */
export function depositMinor(totalMinor: number, percent: number): number {
  return Math.floor((totalMinor * percent) / 100);
}
