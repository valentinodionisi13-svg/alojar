import { describe, expect, it } from "vitest";
import { emptyMedia, mediaPathSchema, mediaSchema, moveItem, sniffImage } from "./media";

const id = "0b9c6d4e-7a1f-4c3b-9d2e-1f5a8b7c6d5e";

describe("sniffImage", () => {
  it("recognises JPEG, PNG and WebP by their bytes", () => {
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe("png");
    expect(sniffImage(new TextEncoder().encode("RIFF1234WEBPVP8 "))).toBe("webp");
  });
  it("refuses SVG, HTML and empty files", () => {
    expect(sniffImage(new TextEncoder().encode("<svg xmlns='x'></svg>"))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("<html><script>"))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });
});

describe("media paths", () => {
  it("accepts only org/site/file paths", () => {
    expect(mediaPathSchema.safeParse(`${id}/${id}/${id}.jpg`).success).toBe(true);
    expect(mediaPathSchema.safeParse(`${id}/${id}/${id}.svg`).success).toBe(false);
    expect(mediaPathSchema.safeParse(`${id}/${id}/../${id}.jpg`).success).toBe(false);
    expect(mediaPathSchema.safeParse("https://evil.example/x.jpg").success).toBe(false);
  });
  it("fills the defaults and caps the lists", () => {
    expect(mediaSchema.parse({})).toEqual(emptyMedia());
    const tooMany = Array.from({ length: 31 }, () => `${id}/${id}/${id}.jpg`);
    expect(mediaSchema.safeParse({ gallery: tooMany }).success).toBe(false);
  });
});

describe("moveItem", () => {
  it("swaps a photo with the one before or after it", () => {
    expect(moveItem(["a", "b", "c"], "b", "earlier")).toEqual(["b", "a", "c"]);
    expect(moveItem(["a", "b", "c"], "b", "later")).toEqual(["a", "c", "b"]);
  });
  it("leaves the list alone at the edges or for an unknown photo", () => {
    const list = ["a", "b"];
    expect(moveItem(list, "a", "earlier")).toBe(list);
    expect(moveItem(list, "b", "later")).toBe(list);
    expect(moveItem(list, "z", "later")).toBe(list);
  });
  it("does not change the original list", () => {
    const list = ["a", "b"];
    moveItem(list, "a", "later");
    expect(list).toEqual(["a", "b"]);
  });
});
