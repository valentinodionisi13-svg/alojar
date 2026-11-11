import { describe, expect, it } from "vitest";
import { minorToInput } from "./format";
import { parsePriceToMinor } from "./schemas";

describe("minorToInput", () => {
  it("round-trips with the parser", () => {
    for (const minor of [0, 7, 100, 8_500_000, 8_500_050, 125_000_000]) {
      expect(parsePriceToMinor(minorToInput(minor))).toBe(minor);
    }
  });
});
