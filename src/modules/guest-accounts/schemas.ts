import { z } from "zod";

/** Error messages are translation keys under `guest.errors`, resolved by the caller. */
const email = z.string().trim().toLowerCase().pipe(z.email({ error: "invalidEmail" }));
const password = z.string().min(10, { error: "passwordShort" }).max(128, { error: "passwordShort" });
const name = z.string().trim().min(1, { error: "nameRequired" }).max(60, { error: "nameRequired" });
const phone = z
  .string()
  .trim()
  .transform((v) => v.replace(/[^\d+]/g, ""))
  .refine((v) => /^\+?\d{8,15}$/.test(v), { error: "phoneInvalid" });
const code = z.string().trim().regex(/^\d{6,10}$/, { error: "codeFormat" });

export const registerSchema = z.object({ firstName: name, lastName: name, phone, email, password });
export const loginSchema = z.object({ email, password: z.string().min(1, { error: "passwordRequired" }).max(256) });
export const verifySchema = z.object({ email, code });
export const emailOnlySchema = z.object({ email });
export const resetSchema = z.object({ email, code, password });
export const profileSchema = z.object({ firstName: name, lastName: name, phone });
export const passwordSchema = z.object({ password });

export type FieldKey = "firstName" | "lastName" | "phone" | "email" | "password" | "code";

export type GuestFormState = {
  error?: string;
  notice?: string;
  fieldErrors?: Partial<Record<FieldKey, string>>;
  /** Which step the form shows next. */
  step?: "verify" | "reset";
  email?: string;
  ok?: boolean;
};

/** Only same-site relative paths are accepted as a destination after signing in. */
export function safePath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.length > 300) return fallback;
  return value;
}
