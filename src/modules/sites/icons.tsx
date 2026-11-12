import type { ReactNode } from "react";

/** Small outline icons for the public pages. Drawn here so the site needs no icon package. Decorative: the text next to them says it all. */
const PATHS: Record<string, ReactNode> = {
  people: <><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><circle cx="17" cy="9" r="2.4" /><path d="M16.5 14.6c2.7.1 4.5 1.9 4.5 4.4" /></>,
  bed: <><path d="M3 18V7" /><path d="M3 14h18v4" /><path d="M21 14v-2.5a3 3 0 0 0-3-3h-7V14" /><circle cx="7" cy="11" r="1.6" /></>,
  wifi: <><path d="M2.5 9.5a14 14 0 0 1 19 0" /><path d="M5.8 12.9a9.3 9.3 0 0 1 12.4 0" /><path d="M9.1 16.2a4.6 4.6 0 0 1 5.8 0" /><circle cx="12" cy="19.2" r=".9" fill="currentColor" /></>,
  parking: <><rect x="4" y="3.5" width="16" height="17" rx="3" /><path d="M9.5 16.5v-9h3.3a2.8 2.8 0 0 1 0 5.6H9.5" /></>,
  pool: <><path d="M3 18c1.5 0 1.5 1 3 1s1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1" /><path d="M3 14c1.5 0 1.5 1 3 1s1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1" /><path d="M8 11V6a2 2 0 0 1 4 0M14 11V6a2 2 0 0 1 4 0M8 8.5h6" /></>,
  kitchen: <><rect x="4" y="3.5" width="16" height="17" rx="2.5" /><path d="M4 9h16" /><circle cx="8" cy="6.2" r=".7" fill="currentColor" /><circle cx="11" cy="6.2" r=".7" fill="currentColor" /><rect x="8" y="12" width="8" height="5" rx="1" /></>,
  airConditioning: <><rect x="3" y="5" width="18" height="7" rx="2" /><path d="M7 15.5c0 1.2-.8 1.6-.8 2.7M12 15.5c0 1.2-.8 1.6-.8 2.7M17 15.5c0 1.2-.8 1.6-.8 2.7" /></>,
  heating: <><path d="M12 3c2.5 3 4.5 5 4.5 8.2A4.5 4.5 0 0 1 12 16a4.5 4.5 0 0 1-4.5-4.8C7.5 9.5 8.8 8.2 9.8 7c.4 1.4 1.2 2 2.2 2.3C12.4 7 12.2 5 12 3Z" /><path d="M8 20h8" /></>,
  grill: <><path d="M4 11h16a8 8 0 0 1-16 0Z" /><path d="M8 19.5 7 22M16 19.5 17 22" /><path d="M8 3.5c0 1.2 1 1.4 1 2.5M12 3.5c0 1.2 1 1.4 1 2.5M16 3.5c0 1.2 1 1.4 1 2.5" /></>,
  tv: <><rect x="3" y="5" width="18" height="12" rx="2" /><path d="M9 21h6M12 17v4" /></>,
  breakfast: <><path d="M4 9h12v4a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9Z" /><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16" /><path d="M7 3.5c0 1.2 1 1.4 1 2.5M11 3.5c0 1.2 1 1.4 1 2.5" /></>,
  petsAllowed: <><circle cx="6.5" cy="10" r="1.7" /><circle cx="10.5" cy="6.5" r="1.7" /><circle cx="15.5" cy="6.5" r="1.7" /><circle cx="19" cy="10.5" r="1.7" /><path d="M12.8 11.5c-2.6 0-5 3.3-5 5.4 0 1.8 1.5 2.6 3 2.1 1.2-.4 2.2-.4 3.4 0 1.5.5 3-.3 3-2.1 0-2.1-1.8-5.4-4.4-5.4Z" /></>,
  laundry: <><rect x="4" y="3.5" width="16" height="17" rx="2.5" /><circle cx="12" cy="13.5" r="4" /><circle cx="7.5" cy="7" r=".7" fill="currentColor" /><path d="M10 12.5c1 .8 2 .8 3.5 1.5" /></>,
  view: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  card: <><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M3 10h18M7 15h4" /></>,
  shield: <><path d="M12 3 5 6v5.5c0 4.2 2.8 7.4 7 9.5 4.2-2.1 7-5.3 7-9.5V6l-7-3Z" /><path d="m8.8 12 2.2 2.2 4.2-4.4" /></>,
  user: <><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c0-3.6 3-6 7-6s7 2.4 7 6" /></>,
  pin: <><path d="M12 21s6.5-5.6 6.5-11A6.5 6.5 0 0 0 5.5 10C5.5 15.4 12 21 12 21Z" /><circle cx="12" cy="10" r="2.4" /></>,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
};

export function Icon({ name, className = "size-6" }: { name: string; className?: string }) {
  const path = PATHS[name] ?? PATHS.check;
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      {path}
    </svg>
  );
}
