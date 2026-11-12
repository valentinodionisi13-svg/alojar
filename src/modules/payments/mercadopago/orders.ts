import { z } from "zod";

/** Only the fields we rely on; everything else is ignored. */
export const orderSchema = z.object({
  id: z.string().min(1),
  status: z.string(),
  status_detail: z.string().optional(),
  external_reference: z.string().nullish(),
  total_amount: z.union([z.string(), z.number()]).optional(),
  transactions: z
    .object({
      payments: z
        .array(z.object({ id: z.union([z.string(), z.number()]).transform(String), amount: z.union([z.string(), z.number()]).optional() }))
        .optional(),
    })
    .optional(),
});
export type MpOrder = z.infer<typeof orderSchema>;

export type OrderOutcome =
  | { kind: "paid"; paymentId: string; amountMinor: number }
  | { kind: "refunded"; paymentId: string }
  | { kind: "canceled" }
  | { kind: "ignore" };

/** "1500.00" -> 150000. Strings and numbers; anything else is null. */
export function toMinor(value: string | number | undefined): number | null {
  if (value === undefined) return null;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export function toDecimal(minor: number): string {
  return (minor / 100).toFixed(2);
}

/** Status table from Mercado Pago's order-status page: paid = processed + accredited. */
export function interpretOrder(order: MpOrder): OrderOutcome {
  const paymentId = order.transactions?.payments?.[0]?.id;
  if (order.status === "processed" && order.status_detail === "accredited") {
    const amountMinor = toMinor(order.total_amount);
    return paymentId && amountMinor !== null ? { kind: "paid", paymentId, amountMinor } : { kind: "ignore" };
  }
  if (order.status === "refunded") return paymentId ? { kind: "refunded", paymentId } : { kind: "ignore" };
  if (order.status === "canceled") return { kind: "canceled" };
  return { kind: "ignore" };
}
