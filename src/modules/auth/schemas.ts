import { z } from "zod";

/** Error messages are translation keys under `auth.errors`, resolved by the caller. */
const email = z.string().trim().toLowerCase().pipe(z.email({ error: "invalidEmail" }));

export const loginSchema = z.object({
  email,
  password: z.string().min(1, { error: "passwordRequired" }).max(256),
});

export const signUpSchema = z.object({
  email,
  password: z.string().min(10, { error: "passwordShort" }).max(128, { error: "passwordShort" }),
});

export const codeSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, { error: "codeFormat" }),
});

export const invitationTokenSchema = z.string().trim().min(20).max(200).regex(/^[A-Za-z0-9_-]+$/);

export type FieldErrors = Partial<Record<"email" | "password" | "code" | "fullName", string>>;

export const fullNameSchema = z.string().trim().min(1, { error: "nameRequired" }).max(120, { error: "nameRequired" });
