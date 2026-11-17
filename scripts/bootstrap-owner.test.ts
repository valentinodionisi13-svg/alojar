import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  describePreparation,
  ownerInsertStatement,
  parseOwnerUserId,
  prepareOwnerRegistration,
  readEnvironment,
  type AuthAdminLookup,
  type AuthFactorLike,
} from "./bootstrap-owner-core";

const OWNER_ID = "e2e00000-0000-4000-8000-0000000000d0";
const verifiedTotp: AuthFactorLike = { factor_type: "totp", status: "verified" };

/** An Auth admin lookup that records its calls. It is the ONLY capability the helper receives. */
function lookup(user: { factors?: AuthFactorLike[] | null } | null, error: { message?: string } | null = null) {
  const getUserById = vi.fn<AuthAdminLookup["getUserById"]>(async () => ({ data: user ? { user } : { user: null }, error }));
  return { admin: { getUserById } satisfies AuthAdminLookup, getUserById };
}

describe("scenario 1: a valid user with a verified TOTP factor", () => {
  it("is accepted and the id comes back normalized", async () => {
    const { admin, getUserById } = lookup({ factors: [verifiedTotp] });
    await expect(prepareOwnerRegistration(OWNER_ID.toUpperCase(), admin)).resolves.toBe(OWNER_ID);
    expect(getUserById).toHaveBeenCalledExactlyOnceWith(OWNER_ID);
  });

  it("prepares exactly one statement and says what is still pending", () => {
    const report = describePreparation(OWNER_ID);
    expect(ownerInsertStatement(OWNER_ID)).toBe(`insert into public.platform_owner (user_id) values ('${OWNER_ID}');`);
    expect(report).toContain(ownerInsertStatement(OWNER_ID));
    expect(report).toContain("NO escribió nada");
    expect(report).toContain("Acción manual pendiente");
    expect(report).toContain("editor SQL");
    expect(report).toContain("postgres");
    expect(report.match(/insert into/g)).toHaveLength(1);
  });

  it("accepts a user that has an unverified factor next to a verified one", async () => {
    const { admin } = lookup({ factors: [{ factor_type: "totp", status: "unverified" }, verifiedTotp] });
    await expect(prepareOwnerRegistration(OWNER_ID, admin)).resolves.toBe(OWNER_ID);
  });
});

describe("scenario 2: not enough MFA", () => {
  it.each([
    ["no factors at all", { factors: [] }],
    ["factors missing from the answer", {}],
    ["factors null", { factors: null }],
  ])("is refused when the user has %s", async (_name, user) => {
    const { admin } = lookup(user);
    await expect(prepareOwnerRegistration(OWNER_ID, admin)).rejects.toThrow(/no tiene un factor TOTP.*aal2/);
  });

  it("is refused when the only TOTP factor is not verified", async () => {
    const { admin } = lookup({ factors: [{ factor_type: "totp", status: "unverified" }] });
    await expect(prepareOwnerRegistration(OWNER_ID, admin)).rejects.toThrow(/sin verificar/);
  });

  it("is refused when the only verified factor is not TOTP (the panel's second step is a TOTP code)", async () => {
    const { admin } = lookup({ factors: [{ factor_type: "phone", status: "verified" }] });
    await expect(prepareOwnerRegistration(OWNER_ID, admin)).rejects.toThrow(/no tiene un factor TOTP/);
  });
});

describe("scenario 3: the user does not exist", () => {
  it("is refused when Auth has no such user", async () => {
    const { admin } = lookup(null);
    await expect(prepareOwnerRegistration(OWNER_ID, admin)).rejects.toThrow(/No existe un usuario/);
  });

  it("is refused when the lookup fails, and the error text of the service is not repeated", async () => {
    const { admin } = lookup(null, { message: "internal detail with a secret" });
    const attempt = prepareOwnerRegistration(OWNER_ID, admin);
    await expect(attempt).rejects.toThrow(/No existe un usuario/);
    await expect(attempt).rejects.not.toThrow(/secret/);
  });
});

describe("scenario 4: an invalid or hostile id", () => {
  const invalid: Array<[string, string | undefined]> = [
    ["undefined", undefined],
    ["empty", ""],
    ["plain text", "not-a-uuid"],
    ["SQL injection", "x'); drop table public.platform_owner; --"],
    ["a valid UUID followed by SQL", `${OWNER_ID}'); delete from public.platform_owner; --`],
    ["a valid UUID with a trailing newline", `${OWNER_ID}\n`],
    ["a valid UUID with spaces around", ` ${OWNER_ID} `],
    ["a valid UUID in quotes", `'${OWNER_ID}'`],
    ["a valid UUID in braces", `{${OWNER_ID}}`],
    ["the nil UUID", "00000000-0000-0000-0000-000000000000"],
    ["wrong length", "e2e00000-0000-4000-8000-0000000000d"],
    ["non-hex characters", "g2e00000-0000-4000-8000-0000000000d0"],
    ["two ids", `${OWNER_ID},${OWNER_ID}`],
  ];
  it.each(invalid)("%s is refused before anything is asked of Supabase", async (_name, value) => {
    const { admin, getUserById } = lookup({ factors: [verifiedTotp] });
    await expect(prepareOwnerRegistration(value, admin)).rejects.toThrow(/UUID válido/);
    expect(getUserById).not.toHaveBeenCalled();
    expect(() => parseOwnerUserId(value)).toThrow();
    expect(() => ownerInsertStatement(value as string)).toThrow();
  });

  it("the prepared statement can only ever contain the validated id", () => {
    expect(ownerInsertStatement(OWNER_ID)).toMatch(/^insert into public\.platform_owner \(user_id\) values \('[0-9a-f-]{36}'\);$/);
  });
});

describe("scenario 5: missing configuration", () => {
  const full = { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SECRET_KEY: "the-key", PLATFORM_OWNER_USER_ID: OWNER_ID };

  it("reads a complete environment", () => {
    expect(readEnvironment(full)).toEqual({ url: full.NEXT_PUBLIC_SUPABASE_URL, secret: "the-key", userId: OWNER_ID });
  });

  it.each(Object.keys(full))("names %s when it is missing, and prints no value", (name) => {
    const env: Record<string, string | undefined> = { ...full, [name]: undefined };
    const attempt = () => readEnvironment(env);
    expect(attempt).toThrow(name);
    expect(attempt).not.toThrow(/the-key/);
  });

  it("lists every missing variable", () => {
    expect(() => readEnvironment({})).toThrow(/NEXT_PUBLIC_SUPABASE_URL.*SUPABASE_SECRET_KEY.*PLATFORM_OWNER_USER_ID/);
  });
});

describe("no route to write platform_owner with the service role", () => {
  const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");
  const files = { cli: read("./bootstrap-owner.ts"), core: read("./bootstrap-owner-core.ts") };
  // Comments explain what the script does NOT do, so they are left out of the check: only code counts.
  const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it.each(Object.entries(files))("%s never reaches a table, a function or a write", (_name, source) => {
    for (const forbidden of [/\.from\(/, /\.rpc\(/, /\.insert\(/, /\.upsert\(/, /\.update\(/, /\.delete\(/, /\.storage\b/]) {
      expect(code(source)).not.toMatch(forbidden);
    }
  });

  it("hands the helper `supabase.auth.admin` and nothing else", () => {
    expect(code(files.cli)).toMatch(/prepareOwnerRegistration\(userId, supabase\.auth\.admin\)/);
    expect(code(files.cli).match(/supabase\./g)).toHaveLength(1);
  });

  it("only ever prints the report and error texts: no secret, key or URL reaches the console", () => {
    const logged = code(files.cli).match(/console\.[a-z]+\([^;]*\);/g) ?? [];
    expect(logged.length).toBeGreaterThan(0);
    for (const call of logged) expect(call).not.toMatch(/secret|url|process\.env/i);
  });

  it("the report holds no key, token or URL", () => {
    const report = describePreparation(OWNER_ID);
    expect(report).not.toMatch(/https?:\/\//);
    expect(report).not.toMatch(/eyJ|sb_secret|service_role|SUPABASE_SECRET_KEY/);
  });
});
