/** Locales and currency defaults. Adding a language = adding messages/<locale>.json here. */
export const locales = ["es"] as const;
export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "es";
export const defaultCurrency = "ARS";
export const defaultTimeZone = "America/Argentina/Buenos_Aires";

export function isLocale(value: string | null | undefined): value is Locale {
  return (locales as readonly string[]).includes(value ?? "");
}
