"use server";

import { cookies } from "next/headers";
import { THEME_COOKIE, themeSchema } from "./theme";

/**
 * Stores the visual theme. It is a per-browser preference (no organization data),
 * so there is no permission to check; the value is validated before use.
 */
export async function setTheme(value: string): Promise<void> {
  const parsed = themeSchema.safeParse(value);
  if (!parsed.success) return;
  const store = await cookies();
  if (parsed.data === "auto") {
    store.delete(THEME_COOKIE);
    return;
  }
  store.set(THEME_COOKIE, parsed.data, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: false,
  });
}
