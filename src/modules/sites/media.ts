import { z } from "zod";

/** Logo and photos of public sites live in one public Storage bucket (ADR 0021). */
export const MEDIA_BUCKET = "site-media";
export const MEDIA_LIMITS = { gallery: 30, unit: 15, maxBytes: 2_500_000 } as const;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** <organization id>/<site id>/<file id>.<ext>: the only shape a stored photo path can have. */
export const mediaPathSchema = z.string().regex(new RegExp(`^${UUID}/${UUID}/${UUID}\\.(jpg|png|webp)$`));

export const mediaSchema = z.object({
  logo: mediaPathSchema.nullable().default(null),
  cover: mediaPathSchema.nullable().default(null),
  gallery: z.array(mediaPathSchema).max(MEDIA_LIMITS.gallery).default([]),
  units: z.record(z.uuid(), z.array(mediaPathSchema).max(MEDIA_LIMITS.unit)).default({}),
});
export type SiteMedia = z.infer<typeof mediaSchema>;

export function emptyMedia(): SiteMedia {
  return { logo: null, cover: null, gallery: [], units: {} };
}

export function mediaUrl(path: string): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${MEDIA_BUCKET}/${path}`;
}

/** What the bytes really are, whatever the file name or the browser said. Only JPEG, PNG and WebP pass. */
export function sniffImage(bytes: Uint8Array): "jpg" | "png" | "webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

export const CONTENT_TYPE = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;

/** Swaps a photo with its neighbour. Returns the same list when it cannot move (not found, first or last). */
export function moveItem(list: string[], path: string, direction: "earlier" | "later"): string[] {
  const from = list.indexOf(path);
  const to = direction === "earlier" ? from - 1 : from + 1;
  if (from < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
