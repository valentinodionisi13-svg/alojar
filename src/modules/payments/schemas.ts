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

export type FormState = { error?: string; fieldErrors?: Record<string, string>; done?: boolean };

/** Deposit in minor units: percentage of the total, rounded down to whole minor units. */
export function depositMinor(totalMinor: number, percent: number): number {
  return Math.floor((totalMinor * percent) / 100);
}
