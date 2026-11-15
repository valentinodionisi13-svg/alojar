import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { NavLinks, type NavItem } from "@/components/nav-links";
import { brand } from "@/config/brand";
import { requirePlatformOwner } from "@/lib/auth/context";
import { signOut } from "@/modules/auth";

// Every screen depends on the signed-in session, so none has a static shell to validate.
export const instant = false;

export default async function PlatformLayout({ children }: { children: ReactNode }) {
  await requirePlatformOwner();
  const t = await getTranslations("platform.nav");
  const items: NavItem[] = [
    { href: "/", label: t("dashboard"), icon: "home" },
    { href: "/organizaciones", label: t("organizations"), icon: "properties" },
    { href: "/planes", label: t("plans"), icon: "collections" },
    { href: "/auditoria", label: t("audit"), icon: "bookings" },
  ];
  return (
    <div className="flex min-h-screen flex-wrap gap-4 p-3 md:p-4">
      <nav aria-label={t("menu")} className="glass-dark flex flex-1 basis-44 flex-col gap-0.5 rounded-[28px] px-4 py-6 md:max-w-60">
        <span className="px-4 pb-6 text-xl font-semibold tracking-tight text-white">{brand.name}</span>
        <NavLinks items={items} />
        <form action={signOut} className="mt-auto pt-6">
          <button type="submit" className="flex min-h-11 w-full items-center rounded-full px-4 text-[15px] text-white/80 hover:bg-white/15">{t("signOut")}</button>
        </form>
      </nav>
      <main className="min-w-0 flex-[999_1_28rem] px-3 py-6 md:px-8">{children}</main>
    </div>
  );
}
