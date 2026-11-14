"use client";

import Image from "next/image";
import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { MEDIA_LIMITS, mediaUrl, type SiteMedia } from "./media";
import { moveSitePhoto, removeSitePhoto, uploadSitePhoto } from "./photo-actions";

type Kind = "logo" | "cover" | "gallery" | "unit";

/** Shrinks a photo in the browser: smaller to upload, faster for visitors, and the camera's location data is dropped. */
async function shrink(file: File, kind: Kind): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const longest = kind === "logo" ? 800 : 1600;
  const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas");
  if (kind !== "logo") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("blob"))), kind === "logo" ? "image/png" : "image/jpeg", 0.82),
  );
}

function Slot({ propertyId, kind, unitTypeId, title, help, photos, max, onMedia }: {
  propertyId: string; kind: Kind; unitTypeId?: string; title: string; help: string; photos: string[]; max: number;
  onMedia: (media: SiteMedia) => void;
}) {
  const t = useTranslations("sites.photos");
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const single = max === 1;
  const id = `file-${kind}-${unitTypeId ?? "x"}`;

  function pick(files: FileList | null) {
    if (!files || files.length === 0) return;
    const chosen = Array.from(files).slice(0, single ? 1 : Math.max(0, max - photos.length));
    setError("");
    start(async () => {
      for (const file of chosen) {
        try {
          const blob = await shrink(file, kind);
          const body = new FormData();
          body.set("propertyId", propertyId);
          body.set("kind", kind);
          if (unitTypeId) body.set("unitTypeId", unitTypeId);
          body.set("file", blob, "photo");
          const result = await uploadSitePhoto(body);
          if (!result.ok) { setError(result.error); break; }
          onMedia(result.media);
        } catch {
          setError(t("errors.type"));
          break;
        }
      }
      if (input.current) input.current.value = "";
    });
  }

  function remove(path: string) {
    setError("");
    start(async () => {
      const result = await removeSitePhoto({ propertyId, kind, unitTypeId, path });
      if (result.ok) onMedia(result.media);
      else setError(result.error);
    });
  }

  function reorder(path: string, direction: "earlier" | "later") {
    if (kind !== "gallery" && kind !== "unit") return;
    setError("");
    start(async () => {
      const result = await moveSitePhoto({ propertyId, kind, unitTypeId, path, direction });
      if (result.ok) onMedia(result.media);
      else setError(result.error);
    });
  }

  const full = !single && photos.length >= max;
  const canOrder = (kind === "gallery" || kind === "unit") && photos.length > 1;
  return (
    <section className="glass-soft flex flex-col gap-3 rounded-panel p-5" aria-labelledby={`${id}-t`}>
      <div className="flex flex-col gap-0.5">
        <h3 id={`${id}-t`} className="text-[17px] font-semibold">{title}</h3>
        <p className="text-[15px] text-muted">{help}</p>
        {canOrder ? <p className="text-[14px] text-muted">{t("orderHint")}</p> : null}
      </div>
      {photos.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {photos.map((path, i) => (
            <li key={path} className="flex flex-col gap-1.5">
              <span className={`relative block aspect-[4/3] overflow-hidden rounded-xl bg-glass-soft ${kind === "logo" ? "p-2" : ""}`}>
                <Image src={mediaUrl(path)} alt={t("photoOf", { n: i + 1, name: title })} fill sizes="200px" unoptimized className={kind === "logo" ? "object-contain p-2" : "object-cover"} />
              </span>
              {canOrder ? (
                <span className="flex gap-1.5">
                  <button type="button" disabled={pending || i === 0} onClick={() => reorder(path, "earlier")} aria-label={t("moveEarlier", { n: i + 1 })} className="min-h-11 flex-1 cursor-pointer rounded-xl text-lg hover:bg-glass-soft disabled:cursor-default disabled:opacity-30">‹</button>
                  <button type="button" disabled={pending || i === photos.length - 1} onClick={() => reorder(path, "later")} aria-label={t("moveLater", { n: i + 1 })} className="min-h-11 flex-1 cursor-pointer rounded-xl text-lg hover:bg-glass-soft disabled:cursor-default disabled:opacity-30">›</button>
                </span>
              ) : null}
              <button type="button" disabled={pending} onClick={() => remove(path)} className="min-h-11 cursor-pointer rounded-xl text-[14px] font-medium text-danger hover:bg-glass-soft disabled:opacity-50">
                {t("remove")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {!full ? (
        <div>
          <input ref={input} id={id} type="file" accept="image/jpeg,image/png,image/webp" multiple={!single} className="sr-only" onChange={(e) => pick(e.target.files)} disabled={pending} />
          <label htmlFor={id} className={`cta inline-flex min-h-12 cursor-pointer items-center rounded-full px-5 text-[15px] font-semibold has-[:focus-visible]:outline-2 ${pending ? "opacity-60" : ""}`}>
            {pending ? t("uploading") : single ? (photos.length ? t("replace") : t("add")) : t("addMany")}
          </label>
        </div>
      ) : null}
      {error ? <p role="alert" className="text-[15px] font-medium text-danger">{error}</p> : null}
    </section>
  );
}

export function PhotosEditor({ propertyId, hasSite, initial, unitTypes }: {
  propertyId: string; hasSite: boolean; initial: SiteMedia; unitTypes: { id: string; name: string }[];
}) {
  const t = useTranslations("sites.photos");
  const [media, setMedia] = useState(initial);
  return (
    <section aria-labelledby="fotos-titulo" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="fotos-titulo" className="text-[22px] font-semibold tracking-tight">{t("title")}</h2>
        <p className="text-[15px] text-muted">{hasSite ? t("intro") : t("saveFirst")}</p>
      </div>
      {hasSite ? (
        <>
          <Slot propertyId={propertyId} kind="logo" title={t("logo.title")} help={t("logo.help")} photos={media.logo ? [media.logo] : []} max={1} onMedia={setMedia} />
          <Slot propertyId={propertyId} kind="cover" title={t("cover.title")} help={t("cover.help")} photos={media.cover ? [media.cover] : []} max={1} onMedia={setMedia} />
          <Slot propertyId={propertyId} kind="gallery" title={t("gallery.title")} help={t("gallery.help", { max: MEDIA_LIMITS.gallery })} photos={media.gallery} max={MEDIA_LIMITS.gallery} onMedia={setMedia} />
          {unitTypes.map((u) => (
            <Slot key={u.id} propertyId={propertyId} kind="unit" unitTypeId={u.id} title={t("unit.title", { name: u.name })} help={t("unit.help", { max: MEDIA_LIMITS.unit })} photos={media.units[u.id] ?? []} max={MEDIA_LIMITS.unit} onMedia={setMedia} />
          ))}
        </>
      ) : null}
    </section>
  );
}

/** Photos of one accommodation type, shown inside that accommodation's own screen. */
export function UnitPhotos({ propertyId, unitTypeId, name, initial }: {
  propertyId: string; unitTypeId: string; name: string; initial: string[];
}) {
  const t = useTranslations("sites.photos");
  const [photos, setPhotos] = useState(initial);
  return (
    <Slot
      propertyId={propertyId}
      kind="unit"
      unitTypeId={unitTypeId}
      title={t("unit.title", { name })}
      help={t("unit.help", { max: MEDIA_LIMITS.unit })}
      photos={photos}
      max={MEDIA_LIMITS.unit}
      onMedia={(media) => setPhotos(media.units[unitTypeId] ?? [])}
    />
  );
}
