/**
 * Single source of truth for product identity and hosts.
 * The commercial name and domain are not final: change them here (through
 * environment variables), never inside components.
 */
const rootDomain = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? "alojar.localhost").toLowerCase();

export const brand = {
  /** Working name. Replace through NEXT_PUBLIC_BRAND_NAME. */
  name: process.env.NEXT_PUBLIC_BRAND_NAME ?? "Alojar",
  rootDomain,
  hosts: {
    /** Organization panel. */
    app: `app.${rootDomain}`,
    /** Platform owner panel (Super Admin). */
    admin: `admin.${rootDomain}`,
    /** Guest panel: one account for every property (ADR 0024). */
    account: `cuenta.${rootDomain}`,
  },
  /** Subdomains no property website may claim. */
  reservedSubdomains: [
    "app", "admin", "www", "api", "mail", "smtp", "ftp", "status", "docs",
    "help", "support", "blog", "static", "assets", "cdn", "auth", "login", "staging", "dev", "platform", "cuenta",
  ],
  email: {
    from: process.env.EMAIL_FROM ?? `no-reply@${rootDomain}`,
  },
} as const;

export type Brand = typeof brand;
