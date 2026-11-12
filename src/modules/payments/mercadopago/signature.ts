import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Notification signature. UNVERIFIED against Mercado Pago's documentation (ADR 0018):
 * assumed HMAC-SHA256, hex, over "id:<data.id>;request-id:<x-request-id>;ts:<ts>;",
 * with an alphanumeric data.id in lowercase. Anything that does not match is rejected.
 */
export function parseSignatureHeader(header: string | null): { ts: string; v1: string } | null {
  if (!header) return null;
  const parts = Object.fromEntries(
    header.split(",").map((part) => {
      const [k, ...rest] = part.trim().split("=");
      return [k, rest.join("=")];
    }),
  ) as Record<string, string | undefined>;
  return parts.ts && parts.v1 ? { ts: parts.ts, v1: parts.v1 } : null;
}

export function signatureManifest(dataId: string, requestId: string, ts: string): string {
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  return `id:${id};request-id:${requestId};ts:${ts};`;
}

export function verifySignature(input: {
  secret: string | undefined;
  header: string | null;
  requestId: string | null;
  dataId: string | null;
}): boolean {
  const { secret, header, requestId, dataId } = input;
  if (!secret || !requestId || !dataId) return false;
  const parsed = parseSignatureHeader(header);
  if (!parsed) return false;
  const expected = createHmac("sha256", secret).update(signatureManifest(dataId, requestId, parsed.ts)).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(parsed.v1.toLowerCase());
  return a.length === b.length && timingSafeEqual(a, b);
}
