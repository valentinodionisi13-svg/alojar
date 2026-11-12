/** A drawn landscape used where a real photo is not uploaded yet. Decorative. */
export type SceneKind = "forest" | "sea" | "city" | "room" | "hostel";

const SCENES: Record<SceneKind, { sky: string; far: string; near: string; sun: string }> = {
  forest: { sky: "#cfe3d6", far: "#7aa58f", near: "#2f6f62", sun: "#f3d27a" },
  sea: { sky: "#cfe8f8", far: "#6fb3e0", near: "#1f6fb2", sun: "#fff1b8" },
  city: { sky: "#e4def5", far: "#a59bd0", near: "#5b4a9a", sun: "#ffffff" },
  hostel: { sky: "#ffe58a", far: "#ff9b7a", near: "#e8452e", sun: "#ffffff" },
  room: { sky: "#efe3cf", far: "#d6bf94", near: "#9c6b4a", sun: "#fff6e0" },
};

export function SceneImage({ kind, className = "" }: { kind: SceneKind; className?: string }) {
  const s = SCENES[kind];
  return (
    <svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true" className={className}>
      <rect width="160" height="100" fill={s.sky} />
      <circle cx="120" cy="28" r="13" fill={s.sun} />
      {kind === "city" || kind === "hostel" ? (
        <g fill={s.far}>
          <rect x="14" y="40" width="22" height="60" /><rect x="40" y="26" width="26" height="74" /><rect x="70" y="48" width="20" height="52" /><rect x="94" y="34" width="24" height="66" /><rect x="122" y="50" width="26" height="50" />
        </g>
      ) : (
        <path d="M0 70 L30 40 L58 66 L90 32 L125 68 L160 48 L160 100 L0 100Z" fill={s.far} />
      )}
      {kind === "sea" ? (
        <g><rect y="64" width="160" height="36" fill={s.near} /><path d="M10 78h30M60 86h40M110 76h35" stroke="#fff" strokeOpacity=".6" strokeWidth="2" /></g>
      ) : kind === "room" ? (
        <g><rect y="70" width="160" height="30" fill={s.near} /><rect x="30" y="44" width="70" height="30" rx="5" fill="#fff" /><rect x="30" y="38" width="22" height="14" rx="4" fill="#f0e6d6" /></g>
      ) : (
        <g fill={s.near}><path d="M20 100 L38 54 L56 100Z" /><path d="M60 100 L82 44 L104 100Z" /><path d="M110 100 L128 58 L146 100Z" /></g>
      )}
    </svg>
  );
}
