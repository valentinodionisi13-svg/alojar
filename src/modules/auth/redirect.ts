/**
 * Only same-site relative paths are accepted as a post-login destination.
 * Anything else (other hosts, protocol-relative URLs, backslashes) falls back.
 */
export function safeNext(value: unknown, fallback = "/"): string {
  if (typeof value !== "string") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  if (value.length > 200) return fallback;
  return value;
}

export function withNext(path: string, next: string): string {
  return next === "/" ? path : `${path}?next=${encodeURIComponent(next)}`;
}
