import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { brand } from "./brand";

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

describe("brand is configured in one place", () => {
  it("is not hardcoded in source files or translations", () => {
    const allowed = join(process.cwd(), "src/config/brand.ts");
    const offenders = sourceFiles(join(process.cwd(), "src"))
      .filter((file) => file !== allowed)
      .filter((file) => new RegExp(`\\b${brand.name}\\b`, "i").test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
    const messages = readFileSync(join(process.cwd(), "messages/es.json"), "utf8");
    expect(messages.toLowerCase()).not.toContain(brand.name.toLowerCase());
  });
  it("never lets a property site claim a platform host", () => {
    expect(brand.reservedSubdomains).toEqual(expect.arrayContaining(["app", "admin", "www", "api"]));
  });
});
