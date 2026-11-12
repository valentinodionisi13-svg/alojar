import Image from "next/image";
import { mediaUrl } from "./media";
import { SceneImage, type SceneKind } from "./scene-image";

/** An uploaded photo when there is one, otherwise the drawn scene of the template. */
export function SitePicture({ path, scene, alt = "", className = "", fit = "cover", priority = false, sizes = "(min-width: 1024px) 1024px, 100vw" }: {
  path: string | null | undefined;
  scene: SceneKind;
  alt?: string;
  className?: string;
  fit?: "cover" | "contain";
  priority?: boolean;
  sizes?: string;
}) {
  if (!path) return <SceneImage kind={scene} className={className} />;
  return (
    <span className={`relative block overflow-hidden ${className}`}>
      <Image src={mediaUrl(path)} alt={alt} fill sizes={sizes} unoptimized priority={priority} className={fit === "contain" ? "object-contain object-left" : "object-cover"} />
    </span>
  );
}
