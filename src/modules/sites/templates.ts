/** The closed set of choices a client can make for a site (ADR 0008, ADR 0019): data, never code. */
export const TEMPLATES = ["cabanas", "costa", "urbano", "hostel", "departamentos", "boutique"] as const;
export type TemplateKey = (typeof TEMPLATES)[number];

export const FONT_PAIRS = ["classic", "modern", "strong"] as const;
export type FontPair = (typeof FONT_PAIRS)[number];

/** Suggested accent colors. A client can also type any #rrggbb. */
export const ACCENTS = ["#2f6f62", "#c8872b", "#1f6fb2", "#7a4fd0", "#d6493e", "#1b1f24"] as const;

export const SECTIONS = ["hero", "accommodations", "gallery", "amenities", "location", "faq"] as const;
export type SectionKey = (typeof SECTIONS)[number];

/** Colors used only to draw the small previews in the editor. They are not the site's own styles. */
export const TEMPLATE_LOOK: Record<TemplateKey, { bg: string; ink: string; main: string; second: string }> = {
  cabanas: { bg: "#f4efe4", ink: "#2b3a33", main: "#2f6f62", second: "#c8872b" },
  costa: { bg: "#eef5fb", ink: "#17324d", main: "#1f6fb2", second: "#8cc4ec" },
  urbano: { bg: "#ffffff", ink: "#24203a", main: "#7a4fd0", second: "#e6defa" },
  hostel: { bg: "#fff3c9", ink: "#1b1f24", main: "#e8452e", second: "#1b1f24" },
  departamentos: { bg: "#eceff6", ink: "#2a3350", main: "#5b7ac7", second: "#ffffff" },
  boutique: { bg: "#eadfca", ink: "#3b1a22", main: "#7b2d3b", second: "#c9b48a" },
};
