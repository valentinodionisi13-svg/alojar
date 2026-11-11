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
