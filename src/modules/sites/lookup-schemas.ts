import { z } from "zod";

/** What a guest types to find their booking: the code from the confirmation and the last four phone digits. */
export const lookupSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6}$/, { error: "codeInvalid" }),
  phoneLast4: z.string().transform((v) => v.replace(/\D/g, "")).pipe(z.string().length(4, { error: "phoneInvalid" })),
});

export type LookupResult = {
  code: string;
  status: "pending_payment" | "confirmed" | "checked_in" | "checked_out" | "cancelled";
  propertyName: string;
  unitTypeName: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  total: string;
  paid: string;
  deadline?: string;
};

export type LookupState = { values?: { code: string; phone: string }; error?: string; fieldErrors?: Record<string, string>; result?: LookupResult };
