"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { z } from "zod";
import { logger } from "@/lib/logger";
import { createGuestClient } from "@/lib/supabase/guest";
import { endSessionHere } from "@/lib/supabase/sign-out";
import { verifyTurnstile } from "@/lib/turnstile";
import {
  emailOnlySchema,
  loginSchema,
  passwordSchema,
  profileSchema,
  registerSchema,
  resetSchema,
  safePath,
  verifySchema,
  type FieldKey,
  type GuestFormState,
} from "./schemas";
import { getGuest } from "./session";

// These actions run BEFORE a guest session exists (sign-up, sign-in, reset), so `requirePermission()` does not apply:
// a guest account has no roles. Input is still validated with Zod first, nothing here accepts an organization id,
// and the forms that start a sign-in or a sign-up are protected by the Turnstile check (ADR 0023).

const KEYS: readonly FieldKey[] = ["firstName", "lastName", "phone", "email", "password", "code"];

async function fieldErrorsFrom(error: z.ZodError): Promise<GuestFormState["fieldErrors"]> {
  const t = await getTranslations("guest.errors");
  const out: NonNullable<GuestFormState["fieldErrors"]> = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string" && (KEYS as readonly string[]).includes(key) && !out[key as FieldKey]) {
      out[key as FieldKey] = t(issue.message as never);
    }
  }
  return out;
}

async function isHuman(formData: FormData): Promise<boolean> {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  return verifyTurnstile(formData.get("cf-turnstile-response")?.toString(), ip);
}

function text(formData: FormData, key: string): string {
  return formData.get(key)?.toString() ?? "";
}

/**
 * A panel or platform account arrived through the guest door. Supabase had to create a session to let us find out
 * (the check needs an authenticated call), so that session exists for a moment: end it here, right away.
 * `endSessionHere` removes the guest cookie and asks the server to revoke THIS session only (the one this sign-in just
 * created, held by the guest client). The same person's panel session lives in another cookie, under another client,
 * and is neither read nor touched; other devices are not affected either.
 */
async function discardNonGuestSession(supabase: Awaited<ReturnType<typeof createGuestClient>>): Promise<void> {
  await endSessionHere(supabase);
}

/** Creates the guest account row for the signed-in user. Refused for panel users and the platform owner. */
async function ensureAccount(supabase: Awaited<ReturnType<typeof createGuestClient>>): Promise<boolean> {
  const { error } = await supabase.rpc("create_guest_account");
  if (error) {
    logger.warn({ event: "guest.account.create_refused", code: error.message.includes("panel_user_cannot_be_guest") ? "panel_user" : "other" });
    return false;
  }
  return true;
}

/** Step 1 of sign-up: Supabase emails a code. Same answer whether or not the email already has an account. */
export async function registerGuest(_prev: GuestFormState, formData: FormData): Promise<GuestFormState> {
  const t = await getTranslations("guest.errors");
  if (!(await isHuman(formData))) return { error: t("robotCheck") };
  const parsed = registerSchema.safeParse({
    firstName: text(formData, "firstName"),
    lastName: text(formData, "lastName"),
    phone: text(formData, "phone"),
    email: text(formData, "email"),
    password: text(formData, "password"),
  });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };
  const d = parsed.data;

  const supabase = await createGuestClient();
  const { error } = await supabase.auth.signUp({
    email: d.email,
    password: d.password,
    options: { data: { first_name: d.firstName, last_name: d.lastName, phone: d.phone } },
  });
  if (error) {
    logger.warn({ event: "guest.signup.failed", code: String(error.status ?? "unknown") });
    return { error: error.status === 429 ? t("tooManyAttempts") : t("signupFailed") };
  }
  return { step: "verify", email: d.email };
}

/** Step 2: the code from the email verifies the address and opens the session. */
export async function verifyGuestEmail(_prev: GuestFormState, formData: FormData): Promise<GuestFormState> {
  const t = await getTranslations("guest.errors");
  const parsed = verifySchema.safeParse({ email: text(formData, "email"), code: text(formData, "code") });
  if (!parsed.success) return { step: "verify", email: text(formData, "email"), fieldErrors: await fieldErrorsFrom(parsed.error) };

  const supabase = await createGuestClient();
  const { error } = await supabase.auth.verifyOtp({ email: parsed.data.email, token: parsed.data.code, type: "signup" });
  if (error) {
    logger.warn({ event: "guest.verify.failed", code: String(error.status ?? "unknown") });
    return { step: "verify", email: parsed.data.email, error: error.status === 429 ? t("tooManyAttempts") : t("invalidCode") };
  }
  if (!(await ensureAccount(supabase))) {
    await discardNonGuestSession(supabase);
    return { error: t("notGuestAccount") };
  }
  redirect(safePath(formData.get("next")));
}

export async function resendGuestCode(_prev: GuestFormState, formData: FormData): Promise<GuestFormState> {
  const t = await getTranslations("guest.errors");
  const tr = await getTranslations("guest.auth.verify");
  const parsed = emailOnlySchema.safeParse({ email: text(formData, "email") });
  if (!parsed.success) return { error: t("generic") };
  const supabase = await createGuestClient();
  const { error } = await supabase.auth.resend({ type: "signup", email: parsed.data.email });
  if (error) return { step: "verify", email: parsed.data.email, error: error.status === 429 ? t("tooManyAttempts") : t("generic") };
  return { step: "verify", email: parsed.data.email, notice: tr("resent") };
}

export async function signInGuest(_prev: GuestFormState, formData: FormData): Promise<GuestFormState> {
  const t = await getTranslations("guest.errors");
  if (!(await isHuman(formData))) return { error: t("robotCheck") };
  const parsed = loginSchema.safeParse({ email: text(formData, "email"), password: text(formData, "password") });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };

  const supabase = await createGuestClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    // The email was never verified: send a new code and move to that step.
    if (error.code === "email_not_confirmed") {
      await supabase.auth.resend({ type: "signup", email: parsed.data.email });
      return { step: "verify", email: parsed.data.email };
    }
    const tooMany = error.status === 429;
    logger.warn({ event: "guest.login.failed", code: tooMany ? "rate_limited" : "invalid_credentials" });
    // Same message for an unknown email and a wrong password: no account enumeration.
    return { error: tooMany ? t("tooManyAttempts") : t("invalidCredentials") };
  }
  // A person who signs in with a panel account is not a guest: close that session and answer like a wrong password.
  if (!(await ensureAccount(supabase))) {
    await discardNonGuestSession(supabase);
    return { error: t("invalidCredentials") };
  }
  redirect(safePath(formData.get("next")));
}

/** Local scope on purpose: the same person may also hold a panel session, and signing out here must not end it. */
export async function signOutGuest(formData: FormData): Promise<void> {
  const supabase = await createGuestClient();
  await endSessionHere(supabase);
  redirect(safePath(formData.get("next"), "/auth/login"));
}

/** Always answers the same, so the form never reveals whether an email has an account. */
export async function requestGuestReset(_prev: GuestFormState, formData: FormData): Promise<GuestFormState> {
  const t = await getTranslations("guest.errors");
  if (!(await isHuman(formData))) return { error: t("robotCheck") };
  const parsed = emailOnlySchema.safeParse({ email: text(formData, "email") });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };
  const supabase = await createGuestClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email);
  if (error?.status === 429) return { error: t("tooManyAttempts") };
  if (error) logger.warn({ event: "guest.reset.request_failed", code: String(error.status ?? "unknown") });
  return { step: "reset", email: parsed.data.email };
}

export async function completeGuestReset(_prev: GuestFormState, formData: FormData): Promise<GuestFormState> {
  const t = await getTranslations("guest.errors");
  const parsed = resetSchema.safeParse({ email: text(formData, "email"), code: text(formData, "code"), password: text(formData, "password") });
  if (!parsed.success) return { step: "reset", email: text(formData, "email"), fieldErrors: await fieldErrorsFrom(parsed.error) };

  const supabase = await createGuestClient();
  const { error } = await supabase.auth.verifyOtp({ email: parsed.data.email, token: parsed.data.code, type: "recovery" });
  if (error) {
    logger.warn({ event: "guest.reset.verify_failed", code: String(error.status ?? "unknown") });
    return { step: "reset", email: parsed.data.email, error: error.status === 429 ? t("tooManyAttempts") : t("invalidCode") };
  }
  // The new password is set only for a guest account: a panel or platform account never changes through this door.
  if (!(await ensureAccount(supabase))) {
    await discardNonGuestSession(supabase);
    return { error: t("invalidCode") };
  }
  const { error: updateError } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (updateError) {
    logger.warn({ event: "guest.reset.update_failed", code: String(updateError.status ?? "unknown") });
    return { step: "reset", email: parsed.data.email, error: t("passwordChangeFailed") };
  }
  redirect(safePath(formData.get("next")));
}

/** Name and phone of the signed-in guest. RLS only lets a guest update their own row. */
export async function updateGuestProfile(_prev: GuestFormState, formData: FormData): Promise<GuestFormState> {
  const t = await getTranslations("guest.errors");
  const guest = await getGuest();
  if (!guest) redirect("/auth/login");
  const parsed = profileSchema.safeParse({ firstName: text(formData, "firstName"), lastName: text(formData, "lastName"), phone: text(formData, "phone") });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };

  const supabase = await createGuestClient();
  const { error } = await supabase
    .from("guest_accounts")
    .update({ first_name: parsed.data.firstName, last_name: parsed.data.lastName, phone: parsed.data.phone })
    .eq("user_id", guest.userId);
  if (error) {
    logger.error({ event: "guest.profile.update_failed", code: error.code ?? "unknown" });
    return { error: t("saveFailed") };
  }
  return { ok: true };
}

export async function changeGuestPassword(_prev: GuestFormState, formData: FormData): Promise<GuestFormState> {
  const t = await getTranslations("guest.errors");
  const guest = await getGuest();
  if (!guest) redirect("/auth/login");
  const parsed = passwordSchema.safeParse({ password: text(formData, "password") });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };
  const supabase = await createGuestClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    logger.warn({ event: "guest.password.update_failed", code: String(error.status ?? "unknown") });
    return { error: t("passwordChangeFailed") };
  }
  return { ok: true };
}
