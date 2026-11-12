import { brand } from "@/config/brand";

/** The platform subdomain a public request arrived on, or null (customer domains are not served yet). */
export function subdomainFromHost(rawHost: string | null | undefined): string | null {
  const host = decodeURIComponent(rawHost ?? "").trim().toLowerCase().replace(/:\d+$/, "");
  const suffix = `.${brand.rootDomain}`;
  if (!host.endsWith(suffix)) return null;
  const subdomain = host.slice(0, -suffix.length);
  return subdomain && !subdomain.includes(".") ? subdomain : null;
}
