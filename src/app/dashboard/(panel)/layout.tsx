import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { NavLinks, type NavItem } from "@/components/nav-links";
import { ThemeSwitch } from "@/components/theme-switch";
import { THEME_COOKIE, parseTheme } from "@/lib/theme/theme";
import { cookies } from "next/headers";
import { Logo } from "@/components/logo";
import { resolveMemberContext } from "@/lib/auth/context";
import { NoOrganizationScreen, PanelUnavailableScreen, resolvePanelAccess, signOutPanel } from "@/modules/auth";

// Every screen depends on the signed-in session, so none has a static shell to validate.
export const instant = false;

export default async function PanelLayout({ children }: { children: ReactNode }) {
  // One lookup tells apart: member / nobody signed in / signed in without organization / the lookup itself failed.
  const resolution = await resolveMemberContext();
  const access = resolvePanelAccess(resolution.status);
  if (access === "sign_in") redirect("/auth/login");
  if (resolution.status === "no_membership") return <NoOrganizationScreen email={resolution.email} />;
  if (resolution.status === "error") return <PanelUnavailableScreen reference={resolution.reference} />;
  if (resolution.status !== "member") redirect("/auth/login");
  const { context } = resolution;
  const t = await getTranslations("nav");
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);

  const items: NavItem[] = [{ href: "/", label: t("home"), icon: "home" }];
  if (context.permissions.has("properties.view")) {
    items.push({ href: "/calendario", label: t("calendar"), icon: "calendar" });
    if (context.permissions.has("bookings.view")) items.push({ href: "/reservas", label: t("bookings"), icon: "bookings" });
    items.push({ href: "/alojamientos", label: t("accommodations"), icon: "accommodations" });
    items.push({ href: "/propiedades", label: t("properties"), icon: "properties" });
  }

  if (context.permissions.has("users.manage")) items.push({ href: "/usuarios", label: t("users"), icon: "users" });
  if (context.permissions.has("site.manage")) items.push({ href: "/sitio", label: t("site"), icon: "site" });
  if (context.permissions.has("payment_accounts.manage")) items.push({ href: "/ajustes/cobros", label: t("collections"), icon: "collections" });
  if (context.permissions.has("organization.manage")) items.push({ href: "/ajustes", label: t("settings"), icon: "settings" });

  return (
    <div className="flex min-h-screen flex-wrap gap-4 p-3 md:p-4">
      <nav aria-label={t("menu")} className="glass-dark flex flex-1 basis-44 flex-col gap-0.5 rounded-[28px] px-4 py-6 md:max-w-60">
        <Logo className="px-4 pb-6 text-white" />
        <NavLinks items={items} />
        <div className="mt-auto flex flex-col gap-2 pt-6">
          <ThemeSwitch
            current={theme}
            label={t("theme.label")}
            labels={{ light: t("theme.light"), dark: t("theme.dark"), auto: t("theme.auto") }}
          />
          <form action={signOutPanel}>
            <button type="submit" className="flex min-h-11 w-full cursor-pointer items-center rounded-full px-4 text-[15px] text-white/75 hover:bg-white/10">
              {t("signOut")}
            </button>
          </form>
        </div>
      </nav>
      <main className="min-w-0 flex-[999_1_28rem] px-3 py-6 md:px-8">{children}</main>
    </div>
  );
}
