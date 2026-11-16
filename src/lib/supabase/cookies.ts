import { brand } from "@/config/brand";

/**
 * Options for the session cookie. Host-only (no domain): never visible to property
 * websites on sibling subdomains. `Secure` everywhere except a *.localhost root
 * domain, where the browser serves plain http during development and tests.
 */
export function sessionCookieOptions<T extends object>(options: T) {
  return {
    ...options,
    domain: undefined,
    httpOnly: true,
    secure: !brand.rootDomain.endsWith("localhost"),
    sameSite: "lax" as const,
    path: "/",
  };
}

/** Name of the guest session cookie. The panel and the platform keep the default name, so the two never mix. */
export const GUEST_COOKIE_NAME = "sb-guest-auth";

/**
 * Options for the GUEST session cookie (ADR 0024). One sign-in has to work on the guest panel and on every property
 * site, and those are sibling subdomains, so this cookie (and only this one) is set for the whole root domain.
 * The panel and platform cookies stay host-only. On a `*.localhost` root the cookie stays host-only, because browsers
 * do not accept a domain cookie there.
 */
export function guestSessionCookieOptions<T extends object>(options: T) {
  const local = brand.rootDomain.endsWith("localhost");
  return {
    ...options,
    domain: local ? undefined : `.${brand.rootDomain}`,
    httpOnly: true,
    secure: !local,
    sameSite: "lax" as const,
    path: "/",
  };
}
