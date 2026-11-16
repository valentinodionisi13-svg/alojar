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
  support: {
    /** Lagunear support WhatsApp, digits only with country code (wa.me format). */
    whatsapp: process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? "5491178186735",
  },
  email: {
    from: process.env.EMAIL_FROM ?? `no-reply@${rootDomain}`,
  },
} as const;

export type Brand = typeof brand;
