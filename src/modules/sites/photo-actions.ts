"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/context";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { CONTENT_TYPE, MEDIA_BUCKET, MEDIA_LIMITS, mediaPathSchema, moveItem, sniffImage, type SiteMedia } from "./media";
import { readContent } from "./schemas";

export type PhotoResult = { ok: true; media: SiteMedia } | { ok: false; error: string };

const target = z
  .object({ propertyId: z.uuid(), kind: z.enum(["logo", "cover", "gallery", "unit"]), unitTypeId: z.uuid().optional() })
  .refine((v) => v.kind !== "unit" || v.unitTypeId !== undefined);

const fail = (error: string): PhotoResult => ({ ok: false, error });

/** Reads the site row with the signed-in user's session, so row-level security decides what is visible. */
async function loadSiteRow(propertyId: string) {
  const supabase = await createClient();
  const { data } = await supabase.from("property_sites").select("id, content").eq("property_id", propertyId).maybeSingle();
  return { supabase, site: data };
}

async function saveMedia(supabase: Awaited<ReturnType<typeof createClient>>, site: { id: string; content: unknown }, media: SiteMedia) {
  const raw = (site.content && typeof site.content === "object" ? site.content : {}) as Record<string, unknown>;
  return supabase.from("property_sites").update({ content: { ...raw, media } }).eq("id", site.id);
}

/** Where a photo is listed in the site content: the list it is added to or removed from. */
function listOf(media: SiteMedia, kind: "gallery" | "unit", unitTypeId?: string): string[] {
  return kind === "gallery" ? media.gallery : (media.units[unitTypeId ?? ""] ?? []);
}

/** The browser already shrank the photo; here it is checked again and stored under the organization's own folder. */
export async function uploadSitePhoto(formData: FormData): Promise<PhotoResult> {
  const t = await getTranslations("sites.photos.errors");
  const parsed = target.safeParse({
    propertyId: formData.get("propertyId"),
    kind: formData.get("kind"),
    unitTypeId: formData.get("unitTypeId") || undefined,
  });
  const file = formData.get("file");
  if (!parsed.success || !(file instanceof File)) return fail(t("invalid"));
  if (file.size === 0 || file.size > MEDIA_LIMITS.maxBytes) return fail(t("tooBig"));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = sniffImage(bytes);
  if (!ext) return fail(t("type"));

  const { propertyId, kind, unitTypeId } = parsed.data;
  const context = await requirePermission("site.manage", propertyId);
  const { supabase, site } = await loadSiteRow(propertyId);
  if (!site) return fail(t("noSite"));
  const media = readContent(site.content).media;

  if (kind === "unit") {
    const { data: unit } = await supabase.from("unit_types").select("id").eq("id", unitTypeId as string).eq("property_id", propertyId).maybeSingle();
    if (!unit) return fail(t("invalid"));
  }
  if (kind === "gallery" && media.gallery.length >= MEDIA_LIMITS.gallery) return fail(t("tooMany"));
  if (kind === "unit" && listOf(media, "unit", unitTypeId).length >= MEDIA_LIMITS.unit) return fail(t("tooMany"));

  const { data: quota } = await supabase.rpc("site_media_quota");
  const q = quota as { used_bytes?: number; limit_mb?: number | null } | null;
  if (q?.limit_mb != null && Number(q.used_bytes ?? 0) + file.size > q.limit_mb * 1_048_576) return fail(t("noSpace"));

  const path = `${context.organizationId}/${site.id}/${randomUUID()}.${ext}`;
  const { error: uploadError } = await supabase.storage.from(MEDIA_BUCKET).upload(path, bytes, { contentType: CONTENT_TYPE[ext], cacheControl: "31536000", upsert: false });
  if (uploadError) {
    logger.error({ event: "sites.photo_upload_failed", organizationId: context.organizationId, code: uploadError.name });
    return fail(t("generic"));
  }

  const replaced = kind === "logo" ? media.logo : kind === "cover" ? media.cover : null;
  const next: SiteMedia = { ...media, units: { ...media.units } };
  if (kind === "logo") next.logo = path;
  else if (kind === "cover") next.cover = path;
  else if (kind === "gallery") next.gallery = [...media.gallery, path];
  else next.units[unitTypeId as string] = [...listOf(media, "unit", unitTypeId), path];

  const { error } = await saveMedia(supabase, site, next);
  if (error) {
    await supabase.storage.from(MEDIA_BUCKET).remove([path]);
    logger.error({ event: "sites.photo_save_failed", organizationId: context.organizationId, code: error.code ?? "unknown" });
    return fail(t("generic"));
  }
  if (replaced) await supabase.storage.from(MEDIA_BUCKET).remove([replaced]);
  revalidatePath("/sitio");
  return { ok: true, media: next };
}

const removal = z.object({ propertyId: z.uuid(), kind: z.enum(["logo", "cover", "gallery", "unit"]), unitTypeId: z.uuid().optional(), path: mediaPathSchema });

export async function removeSitePhoto(input: z.input<typeof removal>): Promise<PhotoResult> {
  const t = await getTranslations("sites.photos.errors");
  const parsed = removal.safeParse(input);
  if (!parsed.success) return fail(t("invalid"));
  const { propertyId, kind, unitTypeId, path } = parsed.data;

  const context = await requirePermission("site.manage", propertyId);
  const { supabase, site } = await loadSiteRow(propertyId);
  if (!site) return fail(t("noSite"));
  const media = readContent(site.content).media;

  const next: SiteMedia = { ...media, units: { ...media.units } };
  if (kind === "logo") next.logo = media.logo === path ? null : media.logo;
  else if (kind === "cover") next.cover = media.cover === path ? null : media.cover;
  else if (kind === "gallery") next.gallery = media.gallery.filter((p) => p !== path);
  else if (unitTypeId) next.units[unitTypeId] = listOf(media, "unit", unitTypeId).filter((p) => p !== path);
  else return fail(t("invalid"));

  const { error } = await saveMedia(supabase, site, next);
  if (error) {
    logger.error({ event: "sites.photo_remove_failed", organizationId: context.organizationId, code: error.code ?? "unknown" });
    return fail(t("generic"));
  }
  await supabase.storage.from(MEDIA_BUCKET).remove([path]);
  revalidatePath("/sitio");
  return { ok: true, media: next };
}

const move = z
  .object({ propertyId: z.uuid(), kind: z.enum(["gallery", "unit"]), unitTypeId: z.uuid().optional(), path: mediaPathSchema, direction: z.enum(["earlier", "later"]) })
  .refine((v) => v.kind !== "unit" || v.unitTypeId !== undefined);

/** Changes the order of a gallery or accommodation photo by one place; the first one is the main photo. */
export async function moveSitePhoto(input: z.input<typeof move>): Promise<PhotoResult> {
  const t = await getTranslations("sites.photos.errors");
  const parsed = move.safeParse(input);
  if (!parsed.success) return fail(t("invalid"));
  const { propertyId, kind, unitTypeId, path, direction } = parsed.data;

  const context = await requirePermission("site.manage", propertyId);
  const { supabase, site } = await loadSiteRow(propertyId);
  if (!site) return fail(t("noSite"));
  const media = readContent(site.content).media;

  const next: SiteMedia = { ...media, units: { ...media.units } };
  if (kind === "gallery") next.gallery = moveItem(media.gallery, path, direction);
  else next.units[unitTypeId as string] = moveItem(listOf(media, "unit", unitTypeId), path, direction);

  const { error } = await saveMedia(supabase, site, next);
  if (error) {
    logger.error({ event: "sites.photo_move_failed", organizationId: context.organizationId, code: error.code ?? "unknown" });
    return fail(t("generic"));
  }
  revalidatePath("/sitio");
  return { ok: true, media: next };
}
