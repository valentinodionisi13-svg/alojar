import { z } from "zod";

/** "auto" means: no cookie, follow the device (prefers-color-scheme). */
export const THEMES = ["light", "dark", "auto"] as const;
export type ThemeChoice = (typeof THEMES)[number];

export const THEME_COOKIE = "theme";

export const themeSchema = z.enum(THEMES);

/** Reads the stored cookie value; anything unknown counts as "auto". */
export function parseTheme(value: string | undefined): ThemeChoice {
  const parsed = themeSchema.safeParse(value);
  return parsed.success ? parsed.data : "auto";
}
