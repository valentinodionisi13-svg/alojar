import { redirect } from "next/navigation";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthShell } from "@/components/auth-shell";
import { buttonClass } from "@/components/ui/button";
import { brand } from "@/config/brand";
import { resolveHost } from "@/lib/hosts";
import { createClient } from "@/lib/supabase/server";
import { signOutPanel } from "./actions";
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

/** Same scheme as the rest of the product: plain http only on *.localhost. */
function accountUrl(): string {
  return `${brand.rootDomain.endsWith("localhost") ? "http" : "https"}://${brand.hosts.account}`;
}

/**
 * A signed-in account that belongs to no organization. It is not an error page: it says which account is signed in,
 * ends the session of this browser (and only this one) and goes back to the sign-in screen to use another account.
 * It never mentions or links any other area of the product.
 */
export async function NoOrganizationScreen({ email }: { email?: string }) {
  const t = await getTranslations("auth.noOrganization");
  return (
    <AuthShell title={t("title")} intro={email ? t("introWithEmail", { email, brand: brand.name }) : t("intro", { brand: brand.name })}>
      <form action={signOutPanel}>
        <button type="submit" className={buttonClass("primary", "w-full")}>{t("switch")}</button>
      </form>
      <a href={accountUrl()} className={buttonClass("secondary", "w-full")}>{t("guest")}</a>
      <p className="text-[13px] text-muted">{t("invited")}</p>
    </AuthShell>
  );
}

/**
 * The membership lookup failed (temporary problem). Says so plainly, offers a retry and, as a secondary option, to end
 * this browser's session. It grants nothing and does not claim the account has no organization.
 */
export async function PanelUnavailableScreen({ reference }: { reference: string }) {
  const t = await getTranslations("auth.panelUnavailable");
  return (
    <AuthShell title={t("title")} intro={t("intro")}>
      <div role="alert" className="flex flex-col gap-3">
        <Link href="/" prefetch={false} className={buttonClass("primary", "w-full")}>{t("retry")}</Link>
        <p className="text-[13px] text-muted">{t("reference", { reference })}</p>
      </div>
      <form action={signOutPanel}>
        <button type="submit" className={buttonClass("secondary", "w-full")}>{t("signOut")}</button>
      </form>
    </AuthShell>
  );
}
