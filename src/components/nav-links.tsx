"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavItem = { href: string; label: string };

export function NavLinks({ items, dark = false }: { items: NavItem[]; dark?: boolean }) {
  const pathname = usePathname();
  return (
    <>
      {items.map((item) => {
        const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-11 items-center rounded-full px-4 text-[15px] transition-colors ${
              active
                ? (dark ? "bg-white/20 font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]" : "glass font-semibold")
                : dark
                  ? "text-white/75 hover:bg-white/10"
                  : "text-foreground-soft hover:bg-white/50"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </>
  );
}
