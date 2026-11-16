import { brand } from "@/config/brand";

/**
 * The product symbol: a roof with a chimney over a wave.
 * The roof and chimney follow the text colour (`currentColor`), the wave is the accent orange.
 * This is the "simple" cut of the mark, thick enough to stay readable from 16 px up.
 */
export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={className}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M84 42 V22 H98 V56 Z" fill="currentColor" stroke="currentColor" strokeWidth={12} />
      <path d="M12 66 L60 20 L108 66" stroke="currentColor" strokeWidth={14} />
      <path d="M18 96 q10.5 -11 21 0 t21 0 t21 0 t21 0" stroke="#e0562a" strokeWidth={10} />
    </svg>
  );
}

/** Symbol plus the product name. The name comes from `brand.ts`, never from here. */
export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className ?? ""}`}>
      <LogoMark size={size} />
      <span className="text-xl font-semibold tracking-tight">{brand.name}</span>
    </span>
  );
}
