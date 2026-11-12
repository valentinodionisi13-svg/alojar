import { describe, expect, it } from "vitest";
import { FONTS, THEMES, readableOn } from "./public-theme";
import { FONT_PAIRS, TEMPLATES } from "./templates";

describe("public theme", () => {
  it("has a look for every template and a typography for every pairing", () => {
    for (const key of TEMPLATES) expect(THEMES[key].main).toMatch(/^#[0-9a-f]{6}$/i);
    for (const key of FONT_PAIRS) expect(FONTS[key].heading.length).toBeGreaterThan(0);
  });

  it("picks white text on dark colors and dark text on light colors", () => {
    expect(readableOn("#2f6f62")).toBe("#ffffff");
    expect(readableOn("#1b1f24")).toBe("#ffffff");
    expect(readableOn("#ffd23f")).toBe("#111111");
    expect(readableOn("#ffffff")).toBe("#111111");
  });
});
