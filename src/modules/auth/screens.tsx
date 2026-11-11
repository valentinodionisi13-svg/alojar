import { redirect } from "next/navigation";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthShell } from "@/components/auth-shell";
import { resolveHost } from "@/lib/hosts";
import { createClient } from "@/lib/supabase/server";
import { redirectAfterSignIn } from "./flow";
import { AcceptInvitationForm, LoginForm, MfaChallengeForm, MfaEnrollForm, SignUpForm } from "./forms";
import { safeNext, withNext } from "./redirect";
import { invitationTokenSchema } from "./schemas";

type Search = Promise<{ next?: string; invitation?: string; reauth?: string }>;

async function areaKind() {
  return resolveHost((await headers()).get("host")).kind;
}

export async function LoginScreen({ searchParams }: { searchParams: Search }) {
  const t = await getTranslations("auth.login");
  const next = safeNext((await searchParams).next);
  const kind = await areaKind();

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (user) await redirectAfterSignIn(supabase, kind, next);

  return (
    <AuthShell title={kind === "admin" ? t("platformTitle") : t("title")}>
      <LoginForm next={next} />
      {kind === "app" ? <p className="text-[13px] text-muted">{t("noAccount")}</p> : null}
    </AuthShell>
  );
}

export async function MfaScreen({ searchParams }: { searchParams: Search }) {
  const t = await getTranslations("auth.mfa");
  const search = await searchParams;
  const next = safeNext(search.next);
  // Critical operations ask for a fresh code even when the session is already aal2.
  const reauth = search.reauth === "1";

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(withNext("/auth/login", next));

  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel === "aal2" && !reauth) redirect(next);

  if (aal?.nextLevel === "aal2" || reauth) {
    return (
      <AuthShell title={t("challengeTitle")} intro={t("challengeIntro")}>
        <MfaChallengeForm next={next} />
      </AuthShell>
    );
  }
  return (
    <AuthShell title={t("enrollTitle")} intro={t("enrollIntro")}>
      <MfaEnrollForm next={next} />
    </AuthShell>
  );
}

export async function SignUpScreen({ searchParams }: { searchParams: Search }) {
  const t = await getTranslations("auth.signup");
  const token = invitationTokenSchema.safeParse((await searchParams).invitation);
  return (
    <AuthShell title={t("title")} intro={t("intro")}>
      <SignUpForm invitation={token.success ? token.data : undefined} />
      <Link href="/auth/login" className="text-sm underline">{t("haveAccount")}</Link>
    </AuthShell>
  );
}

export async function InvitationScreen({ params }: { params: Promise<{ token: string }> }) {
  const t = await getTranslations("auth.invitation");
  const token = invitationTokenSchema.safeParse((await params).token);
  if (!token.success) redirect("/auth/login");

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return (
    <AuthShell title={t("title")} intro={user ? t("signedIn") : t("needAccount")}>
      <AcceptInvitationForm token={token.data} signedIn={Boolean(user)} />
    </AuthShell>
  );
}
