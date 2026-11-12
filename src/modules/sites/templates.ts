/** The closed set of choices a client can make for a site (ADR 0008, ADR 0019): data, never code. */
export const TEMPLATES = ["cabanas", "costa", "urbano", "hostel", "departamentos", "boutique"] as const;
export type TemplateKey = (typeof TEMPLATES)[number];

export const FONT_PAIRS = ["classic", "modern", "strong"] as const;
export type FontPair = (typeof FONT_PAIRS)[number];

/** Suggested accent colors. A client can also type any #rrggbb. */
export const ACCENTS = ["#2f6f62", "#c8872b", "#1f6fb2", "#7a4fd0", "#d6493e", "#1b1f24"] as const;

export const SECTIONS = ["hero", "accommodations", "gallery", "amenities", "location", "faq"] as const;
export type SectionKey = (typeof SECTIONS)[number];
