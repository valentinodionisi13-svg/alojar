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
            className={`flex min-h-11 items-center rounded-full px-4 text-[15px] transition-colors ${
              active
                ? "glass font-semibold"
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
