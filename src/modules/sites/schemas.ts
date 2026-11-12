import { z } from "zod";
import { brand } from "@/config/brand";
import { emptyMedia, mediaSchema } from "./media";
import { ACCENTS, FONT_PAIRS, SECTIONS, TEMPLATES, type FontPair, type SectionKey } from "./templates";

const HEX = /^#[0-9a-fA-F]{6}$/;

const optionalText = (max: number, error: string) => z.string().trim().max(max, { error }).default("");

export const siteContentSchema = z.object({
  heroTitle: optionalText(80, "heroTitleLong"),
  heroSubtitle: optionalText(200, "heroSubtitleLong"),
  about: optionalText(1000, "aboutLong"),
  accent: z.string().trim().regex(HEX, { error: "accentInvalid" }),
  fontPair: z.enum(FONT_PAIRS, { error: "fontInvalid" }),
  sections: z
    .array(z.object({ key: z.enum(SECTIONS), visible: z.boolean() }))
    .length(SECTIONS.length, { error: "sectionsInvalid" })
    .refine((list) => new Set(list.map((s) => s.key)).size === SECTIONS.length, { error: "sectionsInvalid" }),
  contact: z.object({
    whatsapp: z
      .string()
      .trim()
      .transform((v) => v.replace(/\D/g, ""))
      .refine((v) => v === "" || /^\d{8,15}$/.test(v), { error: "whatsappInvalid" })
      .default(""),
    email: z.union([z.literal(""), z.string().trim().toLowerCase().pipe(z.email({ error: "emailInvalid" }))]).default(""),
    address: optionalText(200, "addressLong"),
    instagram: optionalText(60, "instagramLong"),
  }),
  /** Logo and photos. Not part of the editor form: the photo actions own it and saving the form keeps it. */
  media: mediaSchema.default(emptyMedia()),
});
export type SiteContent = z.infer<typeof siteContentSchema>;

export const subdomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/, { error: "subdomainInvalid" })
  .refine((v) => !(brand.reservedSubdomains as readonly string[]).includes(v), { error: "subdomainReserved" });

export const siteSchema = z.object({
  propertyId: z.uuid(),
  subdomain: subdomainSchema,
  template: z.enum(TEMPLATES, { error: "templateInvalid" }),
  published: z.boolean(),
  content: siteContentSchema,
});

export type FormState = { error?: string; fieldErrors?: Record<string, string>; done?: boolean };

export const DEFAULT_SECTIONS: { key: SectionKey; visible: boolean }[] = [
  { key: "hero", visible: true },
  { key: "accommodations", visible: true },
  { key: "gallery", visible: true },
  { key: "amenities", visible: true },
  { key: "location", visible: false },
  { key: "faq", visible: false },
];

export function defaultContent(): SiteContent {
  return {
    heroTitle: "",
    heroSubtitle: "",
    about: "",
    accent: ACCENTS[0],
    fontPair: "classic" satisfies FontPair,
    sections: DEFAULT_SECTIONS.map((s) => ({ ...s })),
    contact: { whatsapp: "", email: "", address: "", instagram: "" },
    media: emptyMedia(),
  };
}

/** Content read back from the database: whatever is valid is kept, the rest falls back to the defaults. */
export function readContent(raw: unknown): SiteContent {
  const parsed = siteContentSchema.safeParse(raw);
  return parsed.success ? parsed.data : defaultContent();
}

/** Subdomain suggested from the property's slug: the same rules, so it is almost always valid. */
export function suggestSubdomain(slug: string): string {
  const value = slug.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 50);
  return subdomainSchema.safeParse(value).success ? value : "";
}
