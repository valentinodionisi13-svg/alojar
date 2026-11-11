"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type NavItem = { href: string; label: string };

export function NavLinks({ items }: { items: NavItem[] }) {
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
            className={`flex min-h-11 items-center rounded-control px-3 text-[15px] transition-colors ${
              active
                ? "bg-background font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_1px_var(--ring-soft)]"
                : "text-foreground-soft hover:bg-background"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </>
  );
}
