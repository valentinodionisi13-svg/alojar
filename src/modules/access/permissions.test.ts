import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "./permissions";

const migrations = join(process.cwd(), "supabase/migrations");

describe("permission catalog", () => {
  it("matches the permissions seeded in the database", () => {
    const sql = readdirSync(migrations).sort().map((f) => readFileSync(join(migrations, f), "utf8")).join("\n");
    const block = sql.match(/insert into public\.permissions \(key, description\) values([\s\S]*?);/);
    expect(block).not.toBeNull();
    const seeded = [...block![1].matchAll(/\('([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]);
    expect([...seeded].sort()).toEqual([...PERMISSIONS].sort());
  });
  it("has no duplicates", () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
  });
});
