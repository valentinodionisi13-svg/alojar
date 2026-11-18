"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { z } from "zod";
import { brand } from "@/config/brand";
import { resolveHost } from "@/lib/hosts";
import { createClient } from "@/lib/supabase/server";
import { endSessionHere } from "@/lib/supabase/sign-out";
import { logger } from "@/lib/logger";
import { newReference } from "@/lib/errors";
import {
  codeSchema,
  fullNameSchema,
  invitationTokenSchema,
  loginSchema,
  signUpSchema,
  type FieldErrors,
} from "./schemas";
import { redirectAfterSignIn } from "./flow";
import { safeNext, withNext } from "./redirect";
import type { EnrollState, FormState } from "./state";

// These actions run BEFORE a session or membership exists (sign-in, sign-up,
// MFA, invitation), so `requirePermission()` does not apply to them. Input is
// still validated with Zod first, and nothing here accepts an organization id.

async function area() {
  const host = (await headers()).get("host");
  const target = resolveHost(host);
  return { kind: target.kind, host: host ?? "" };
}

async function fieldErrorsFrom(error: z.ZodError): Promise<FieldErrors> {
  const t = await getTranslations("auth.errors");
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if ((key === "email" || key === "password" || key === "code" || key === "fullName") && !out[key]) {
      out[key] = t(issue.message as never);
    }
  }
  return out;
}

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };

  const t = await getTranslations("auth.errors");
  const next = safeNext(formData.get("next"));
  const { kind } = await area();
  const supabase = await createClient();

  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    const tooMany = error.status === 429;
    logger.warn({ event: "auth.login.failed", area: kind, code: tooMany ? "rate_limited" : "invalid_credentials" });
    // Same message for unknown email and wrong password: no account enumeration.
    return { error: tooMany ? t("tooManyAttempts") : t("invalidCredentials") };
  }

  return redirectAfterSignIn(supabase, kind, next);
}

export async function verifyMfa(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = codeSchema.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };

  const t = await getTranslations("auth.errors");
  const next = safeNext(formData.get("next"));
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.totp.find((f) => f.status === "verified");
  if (!factor) return { error: t("invalidCode") };

  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: parsed.data.code });
  if (error) {
    logger.warn({ event: "auth.mfa.failed", userId: user.id, code: "invalid_code" });
    return { error: t("invalidCode") };
  }
  redirect(next);
}

/** Creates a fresh TOTP factor for the signed-in user and returns the QR to scan. */
export async function startEnroll(): Promise<EnrollState> {
  const t = await getTranslations("auth.errors");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  // Drop abandoned, never-verified factors so the user can restart cleanly.
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const factor of factors?.all ?? []) {
    if (factor.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: factor.id });
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: `${brand.name} ${new Date().toISOString().slice(0, 16)}`,
  });
  if (error || !data) {
    const reference = newReference();
    logger.error({ event: "auth.mfa.enroll_failed", reference, userId: user.id });
    return { error: t("enrollFailed") };
  }
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

export async function confirmEnroll(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = codeSchema.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };

  const t = await getTranslations("auth.errors");
  const next = safeNext(formData.get("next"));
  const factorId = String(formData.get("factorId") ?? "");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  // Only a factor that belongs to this user can be verified: ask the API for the user's own list.
  const { data: factors } = await supabase.auth.mfa.listFactors();
  if (!factors?.all.some((f) => f.id === factorId)) return { error: t("invalidCode") };

  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: parsed.data.code });
  if (error) {
    logger.warn({ event: "auth.mfa.enroll_failed", userId: user.id, code: "invalid_code" });
    return { error: t("invalidCode") };
  }
  redirect(next);
}

export async function signUp(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signUpSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { fieldErrors: await fieldErrorsFrom(parsed.error) };

  const t = await getTranslations("auth.errors");
  const { kind, host } = await area();
  if (kind !== "app") return { error: t("signupFailed") };

  // The link in the confirmation email brings the person back to their invitation.
  const token = invitationTokenSchema.safeParse(formData.get("invitation"));
  const back = token.success ? `/auth/invitation/${token.data}` : "/auth/login";
  const proto = host.startsWith("localhost") || host.includes(".localhost") ? "http" : "https";

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: `${proto}://${host}${back}` },
  });
  if (error) {
    logger.warn({ event: "auth.signup.failed", area: kind, code: String(error.status ?? "unknown") });
    return { error: t("signupFailed") };
  }
  return { done: true };
}

export async function acceptInvitation(_prev: FormState, formData: FormData): Promise<FormState> {
  const t = await getTranslations("auth.errors");
  const name = fullNameSchema.safeParse(formData.get("fullName"));
  if (!name.success) return { fieldErrors: { fullName: t("nameRequired") } };
  const token = invitationTokenSchema.safeParse(formData.get("token"));
  if (!token.success) return { error: t("invalidInvitation") };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(withNext("/auth/login", `/auth/invitation/${token.data}`));

  const { error } = await supabase.rpc("accept_invitation", { p_token: token.data });
  if (error) {
    const already = error.message.includes("user_already_belongs_to_an_organization");
    logger.warn({ event: "auth.invitation.rejected", userId: user.id, code: already ? "already_member" : "invalid" });
    return { error: already ? t("alreadyMember") : t("invalidInvitation") };
  }
  // The profile row is created with the account; the person sets their own name.
  await supabase.from("profiles").update({ full_name: name.data }).eq("user_id", user.id);
  logger.info({ event: "auth.invitation.accepted", userId: user.id });
  redirect("/");
}

/**
 * Sign-out of the organization panel (`app.`): ends the session of THIS browser only. The default scope is global and
 * would also revoke the same person's sessions on other devices. The administrative area has its own action
 * (`signOutPlatform`, global on purpose); this one is never used there (ESLint enforces it).
 */
export async function signOutPanel(): Promise<void> {
  const supabase = await createClient();
  await endSessionHere(supabase);
  redirect("/auth/login");
}
