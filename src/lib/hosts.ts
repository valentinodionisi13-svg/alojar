import { brand } from "@/config/brand";

export type HostTarget =
  | { kind: "admin" }
  | { kind: "app" }
  /** Guest panel (ADR 0024). */
  | { kind: "account" }
  | { kind: "root" }
  /** Public website addressed by a platform subdomain or a customer domain. */
  | { kind: "site"; domain: string }
  | { kind: "unknown" };

const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normalizeHost(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase().replace(/\.$/, "").replace(/:\d+$/, "");
}

/**
 * Decides which area of the product serves a request, from its Host header.
 * Pure function: the tenant is NEVER taken from a path, query or body.
 */
export function resolveHost(rawHost: string | null | undefined, config = brand): HostTarget {
  const host = normalizeHost(rawHost);
  if (!host || !HOSTNAME.test(host)) return { kind: "unknown" };

  if (host === config.hosts.admin) return { kind: "admin" };
  if (host === config.hosts.app) return { kind: "app" };
  if (host === config.hosts.account) return { kind: "account" };
  if (host === config.rootDomain || host === `www.${config.rootDomain}`) return { kind: "root" };

  const suffix = `.${config.rootDomain}`;
  if (host.endsWith(suffix)) {
    const subdomain = host.slice(0, -suffix.length);
    // Only one level, and never a reserved name.
    if (subdomain.includes(".") || config.reservedSubdomains.includes(subdomain as never)) {
      return { kind: "unknown" };
    }
    return { kind: "site", domain: host };
  }

  // Anything else is treated as a customer domain; whether it is verified and
  // attached to a property is decided by the database lookup, not here.
  return { kind: "site", domain: host };
}

/** Internal path prefix each area lives under. Requests are always rewritten to it. */
export function areaPrefix(target: HostTarget): string | null {
  switch (target.kind) {
    case "admin": return "/platform";
    case "app": return "/dashboard";
    case "account": return "/guest";
    case "site": return `/sites/${target.domain}`;
    case "root": return "";
    default: return null;
  }
}

const INTERNAL_PREFIXES = ["/platform", "/dashboard", "/sites", "/guest"];

export type RouteDecision =
  | { action: "rewrite"; pathname: string; target: HostTarget }
  | { action: "next"; target: HostTarget }
  | { action: "not_found" };

/**
 * Maps (host, path) to the internal route. Every area is reachable only through
 * its own host: internal prefixes can never be requested directly.
 */
export function routeRequest(rawHost: string | null | undefined, pathname: string, config = brand): RouteDecision {
  const target = resolveHost(rawHost, config);
  // Provider webhooks have no session and are authenticated by signature: served as-is on the panel host only.
  if (target.kind === "app" && isWebhookPath(pathname)) return { action: "next", target };
  const prefix = areaPrefix(target);
  if (prefix === null) return { action: "not_found" };
  if (target.kind === "root") {
    const blocked = INTERNAL_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
    return blocked ? { action: "not_found" } : { action: "next", target };
  }
  return { action: "rewrite", pathname: `${prefix}${pathname === "/" ? "" : pathname}`, target };
}

/** Sign-in, MFA and invitation screens: the only paths reachable without a session. */
export function isAuthPath(pathname: string): boolean {
  return pathname === "/auth" || pathname.startsWith("/auth/");
}

/** Public endpoints called by payment providers. Each verifies its own signature. */
export function isWebhookPath(pathname: string): boolean {
  return pathname.startsWith("/api/webhooks/");
}
