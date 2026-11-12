import type { FontPair, TemplateKey } from "./templates";

/** Look of each template on the public page. Colors come from here, never from customer code. */
export type Theme = {
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  main: string;
  /** Secondary tone used for tints and bands. */
  second: string;
  radius: string;
  /** Border style that makes a template feel different at a glance. */
  line: string;
};

export const THEMES: Record<TemplateKey, Theme> = {
  cabanas: { bg: "#f4efe4", surface: "#fffdf8", ink: "#2b3a33", muted: "#5d6b63", main: "#2f6f62", second: "#c8872b", radius: "14px", line: "1px solid rgba(43,58,51,.14)" },
  costa: { bg: "#eef5fb", surface: "#ffffff", ink: "#17324d", muted: "#4d6a85", main: "#1f6fb2", second: "#8cc4ec", radius: "18px", line: "1px solid rgba(23,50,77,.12)" },
  urbano: { bg: "#ffffff", surface: "#f4f1fc", ink: "#24203a", muted: "#5f5a78", main: "#7a4fd0", second: "#e6defa", radius: "8px", line: "1px solid rgba(36,32,58,.12)" },
  hostel: { bg: "#fff3c9", surface: "#ffffff", ink: "#1b1f24", muted: "#41464d", main: "#e8452e", second: "#ffd23f", radius: "0px", line: "3px solid #1b1f24" },
  departamentos: { bg: "#eceff6", surface: "#ffffff", ink: "#2a3350", muted: "#566080", main: "#5b7ac7", second: "#dfe5f4", radius: "22px", line: "1px solid rgba(42,51,80,.08)" },
  boutique: { bg: "#eadfca", surface: "#f6efe0", ink: "#3b1a22", muted: "#6b4b52", main: "#7b2d3b", second: "#c9b48a", radius: "0px", line: "1px solid rgba(59,26,34,.25)" },
};

export type FontStyle = { heading: string; body: string; headingWeight: number; headingTransform: "none" | "uppercase"; tracking: string };

/** Three typography pairings, all with system fonts so the page loads fast and needs no extra dependency. */
export const FONTS: Record<FontPair, FontStyle> = {
  classic: { heading: 'Georgia, "Times New Roman", serif', body: "var(--font-sans)", headingWeight: 700, headingTransform: "none", tracking: "0" },
  modern: { heading: "var(--font-sans)", body: "var(--font-sans)", headingWeight: 700, headingTransform: "none", tracking: "-0.02em" },
  strong: { heading: '"Arial Narrow", "Helvetica Neue", Impact, sans-serif', body: "var(--font-sans)", headingWeight: 900, headingTransform: "uppercase", tracking: "0.01em" },
};

/** Text color that stays readable on top of a given background (WCAG-style luminance check). */
export function readableOn(hex: string): "#ffffff" | "#111111" {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#111111" : "#ffffff";
}
