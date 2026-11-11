import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { NavLinks, type NavItem } from "@/components/nav-links";
import { brand } from "@/config/brand";
import { getMemberContext } from "@/lib/auth/context";
import { signOut } from "@/modules/auth";

export default async function PanelLayout({ children }: { children: ReactNode }) {
  const context = await getMemberContext();
  if (!context) notFound();
  const t = await getTranslations("nav");

  const items: NavItem[] = [{ href: "/", label: t("home") }];
  if (context.permissions.has("properties.view")) items.push({ href: "/propiedades", label: t("properties") });

  if (context.permissions.has("users.manage")) items.push({ href: "/usuarios", label: t("users") });
  if (context.permissions.has("organization.manage")) items.push({ href: "/ajustes", label: t("settings") });

  return (
    <div className="flex min-h-screen flex-wrap">
      <nav aria-label={t("menu")} className="flex flex-1 basis-44 flex-col gap-0.5 bg-surface px-4 py-6 md:max-w-56">
        <span className="px-3 pb-6 text-xl font-semibold tracking-tight">{brand.name}</span>
        <NavLinks items={items} />
        <form action={signOut} className="mt-auto pt-6">
          <button type="submit" className="flex min-h-11 w-full items-center rounded-control px-3 text-[15px] text-foreground-soft hover:bg-background">
            {t("signOut")}
          </button>
        </form>
      </nav>
      <main className="min-w-0 flex-[999_1_28rem] px-6 py-8 md:px-10">{children}</main>
    </div>
  );
}
