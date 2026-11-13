"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export type NavIcon = "home" | "calendar" | "bookings" | "accommodations" | "properties" | "users" | "site" | "collections" | "settings" | "plain";
export type NavItem = { href: string; label: string; icon?: NavIcon };

const paths: Record<NavIcon, ReactNode> = {
  home: <path d="M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10" />,
  calendar: <><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  bookings: <><path d="M6 3.5h12a1 1 0 0 1 1 1V21l-3-2-3 2-3-2-3 2V4.5a1 1 0 0 1 1-1Z" /><path d="M9 8.5h6M9 12h6" /></>,
  accommodations: <><path d="M3 18.5v-9M3 15h18v3.5M21 15v-3a3 3 0 0 0-3-3h-8v6" /><circle cx="6.5" cy="11.5" r="1.5" /></>,
  properties: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 20v-5h6v5M8.5 8.5h.01M12 8.5h.01M15.5 8.5h.01" /></>,
  users: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3 20c.5-3.5 3-5.5 6-5.5s5.5 2 6 5.5M16 5.5a3 3 0 0 1 0 6M18 14.8c1.7.7 2.7 2.4 3 5.2" /></>,
  site: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.3 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.3-3.5-8.5s1-6 3.5-8.5Z" /></>,
  collections: <><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M3 10.5h18M7 15h3" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18" /></>,
  plain: <circle cx="12" cy="12" r="2" />,
};

export function NavIconSvg({ name }: { name: NavIcon }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}

/** Menu links on dark glass (dashboard and platform alike). */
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
            className={`flex min-h-11 items-center gap-3 rounded-full px-4 text-[15px] transition-colors ${
              active
                ? "bg-white/20 font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]"
                : "text-white/75 hover:bg-white/10"
            }`}
          >
            <NavIconSvg name={item.icon ?? "plain"} />
            {item.label}
          </Link>
        );
      })}
    </>
  );
}
