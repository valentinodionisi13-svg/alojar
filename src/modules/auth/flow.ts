import "server-only";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withNext } from "./redirect";

/**
 * Where a signed-in person goes next: MFA challenge when their account has a
 * verified factor and the session is not yet aal2; MFA enrollment on the
 * platform host (the owner must always hold aal2); otherwise the destination.
 */
export async function redirectAfterSignIn(supabase: SupabaseClient, area: string, next: string): Promise<never> {
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const needsChallenge = aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2";
  const adminWithoutFactor = area === "admin" && aal?.nextLevel !== "aal2";
  if (needsChallenge || adminWithoutFactor) redirect(withNext("/auth/mfa", next));
  redirect(next);
}
