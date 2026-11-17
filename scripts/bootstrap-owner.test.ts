import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  describePreparation,
  EXPECTED_PROJECT_VARIABLE,
  identifyProject,
  LOCAL_PROJECT,
  ownerInsertStatement,
  parseOwnerUserId,
  prepareOwnerRegistration,
  readEnvironment,
  verifyTargetProject,
  type AuthAdminLookup,
  type AuthFactorLike,
  type TargetProject,
} from "./bootstrap-owner-core";

const OWNER_ID = "e2e00000-0000-4000-8000-0000000000d0";
const verifiedTotp: AuthFactorLike = { factor_type: "totp", status: "verified" };
// Made-up refs (20 lowercase letters), only for these tests: no real project reference appears here.
const REF = "abcdefghijklmnopqrst";
const OTHER_REF = "tsrqponmlkjihgfedcba";
const HOSTED: TargetProject = { kind: "hosted", host: `${REF}.supabase.co`, ref: REF };
const LOCAL: TargetProject = { kind: "local", host: "127.0.0.1:54321", ref: null };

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
    const report = describePreparation(OWNER_ID, HOSTED);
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
  const full = { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SECRET_KEY: "the-key", PLATFORM_OWNER_USER_ID: OWNER_ID, [EXPECTED_PROJECT_VARIABLE]: LOCAL_PROJECT };

  it("reads a complete environment", () => {
    expect(readEnvironment(full)).toEqual({ url: full.NEXT_PUBLIC_SUPABASE_URL, secret: "the-key", userId: OWNER_ID, expectedRef: LOCAL_PROJECT });
  });

  it.each(Object.keys(full))("names %s when it is missing, and prints no value", (name) => {
    const env: Record<string, string | undefined> = { ...full, [name]: undefined };
    const attempt = () => readEnvironment(env);
    expect(attempt).toThrow(name);
    expect(attempt).not.toThrow(/the-key/);
  });

  it("lists every missing variable", () => {
    expect(() => readEnvironment({})).toThrow(/NEXT_PUBLIC_SUPABASE_URL.*SUPABASE_SECRET_KEY.*PLATFORM_OWNER_USER_ID.*PLATFORM_OWNER_EXPECTED_PROJECT_REF/);
  });

  it("without the confirmation it explains where to get it (the dashboard, not .env.local) and that no statement is generated", () => {
    const withoutConfirmation = Object.fromEntries(Object.entries(full).filter(([name]) => name !== EXPECTED_PROJECT_VARIABLE));
    expect(() => readEnvironment(withoutConfirmation)).toThrow(/Reference ID[\s\S]*NO de \.env\.local[\s\S]*no se genera ninguna sentencia/);
  });

  it("an empty confirmation counts as missing", () => {
    expect(() => readEnvironment({ ...full, [EXPECTED_PROJECT_VARIABLE]: "" })).toThrow(EXPECTED_PROJECT_VARIABLE);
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

  it("only ever prints the report and error texts: no secret, key, full URL or environment reaches the console", () => {
    const logged = code(files.cli).match(/console\.[a-z]+\([^;]*\);/g) ?? [];
    expect(logged.length).toBeGreaterThan(0);
    for (const call of logged) expect(call).not.toMatch(/secret|url|process\.env/i);
  });

  it("the project is verified BEFORE the client exists, so a wrong or unconfirmed target is never asked about the user", () => {
    const cli = code(files.cli);
    expect(cli).toContain("verifyTargetProject(url, expectedRef)");
    expect(cli.indexOf("verifyTargetProject(")).toBeLessThan(cli.indexOf("createClient("));
    expect(cli.indexOf("verifyTargetProject(")).toBeLessThan(cli.indexOf("prepareOwnerRegistration("));
  });

  it("the report holds no key, token, e-mail or full URL (it names the host and the project ref, nothing more)", () => {
    for (const project of [HOSTED, LOCAL]) {
      const report = describePreparation(OWNER_ID, project);
      expect(report).not.toMatch(/https?:\/\//);
      expect(report).not.toMatch(/eyJ|sb_secret|service_role|SUPABASE_SECRET_KEY|@/);
    }
  });
});

describe("the project is identified and must be confirmed apart from the URL", () => {
  it.each([
    [`https://${REF}.supabase.co`, HOSTED],
    [`https://${REF.toUpperCase()}.SUPABASE.CO/`, HOSTED],
    [`https://${REF}.supabase.co:443`, HOSTED],
    ["http://127.0.0.1:54321", LOCAL],
    ["http://localhost:54321", { kind: "local", host: "localhost:54321", ref: null }],
  ])("identifies %s", (url, expected) => {
    expect(identifyProject(url)).toEqual(expected);
  });

  it.each([
    ["a custom domain", "https://auth.example.com"],
    ["another suffix", `https://${REF}.supabase.red`],
    ["a look-alike", `https://${REF}.supabase.co.evil.com`],
    ["a prefix-only look-alike", `https://x${REF}.supabase.co`],
    ["a short ref", "https://abc.supabase.co"],
    ["plain http for a hosted project", `http://${REF}.supabase.co`],
    ["a non-default port", `https://${REF}.supabase.co:8443`],
    ["a pooler host", `https://aws-0-sa-east-1.pooler.supabase.com`],
    ["credentials", `https://user:pass@${REF}.supabase.co`],
    ["a path", `https://${REF}.supabase.co/rest/v1`],
    ["a query", `https://${REF}.supabase.co/?a=1`],
    ["not a URL", "not a url"],
    ["an empty value", ""],
    ["another scheme", `ftp://${REF}.supabase.co`],
  ])("refuses to identify %s (it cannot be verified), and never invents a ref", (_label, url) => {
    expect(() => identifyProject(url)).toThrow(/No se generó ninguna sentencia/);
  });

  it("accepts the project only when the separately typed ref is exactly the detected one", () => {
    expect(verifyTargetProject(`https://${REF}.supabase.co`, REF)).toEqual(HOSTED);
    expect(verifyTargetProject("http://127.0.0.1:54321", LOCAL_PROJECT)).toEqual(LOCAL);
  });

  it("rejects a project that is not the expected one, and says which one was found and which one was expected", () => {
    const attempt = () => verifyTargetProject(`https://${REF}.supabase.co`, OTHER_REF);
    expect(attempt).toThrow(/NO coincide/);
    expect(attempt).toThrow(new RegExp(`project ref ${REF}`));
    expect(attempt).toThrow(new RegExp(OTHER_REF));
    expect(attempt).toThrow(/No se consultó nada ni se generó ninguna sentencia/);
  });

  it("a hosted project is not accepted with the local confirmation, nor the local stack with a hosted ref", () => {
    expect(() => verifyTargetProject(`https://${REF}.supabase.co`, LOCAL_PROJECT)).toThrow(/NO coincide/);
    expect(() => verifyTargetProject("http://127.0.0.1:54321", REF)).toThrow(/NO coincide/);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["uppercase", REF.toUpperCase()],
    ["with spaces", ` ${REF} `],
    ["in quotes", `"${REF}"`],
    ["too short", "abc"],
    ["the host instead of the ref", `${REF}.supabase.co`],
    ["a URL", `https://${REF}.supabase.co`],
    ["a wildcard", "*"],
  ])("refuses a confirmation that is %s, so there is no implicit or sloppy confirmation", (_label, expected) => {
    expect(() => verifyTargetProject(`https://${REF}.supabase.co`, expected)).toThrow(/formato válido/);
  });

  it("takes the expected ref from nowhere but its own argument: the URL alone can never confirm itself", () => {
    // The only way to get a verified project is to pass a matching second value; there is no default and no fallback to the URL.
    expect(() => verifyTargetProject(`https://${REF}.supabase.co`, undefined)).toThrow();
    const core = readFileSync(fileURLToPath(new URL("./bootstrap-owner-core.ts", import.meta.url)), "utf8");
    expect(core).not.toMatch(/expected\s*=\s*(project|identifyProject|match)/);
  });

  it("the error messages never repeat the URL, a key or credentials", () => {
    for (const attempt of [
      () => verifyTargetProject(`https://user:topsecret@${REF}.supabase.co/path?token=abc`, REF),
      () => verifyTargetProject(`https://${REF}.supabase.co`, OTHER_REF),
      () => identifyProject("https://auth.example.com/secret-path"),
    ]) {
      let message = "";
      try {
        attempt();
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toMatch(/topsecret|token=|secret-path|https?:\/\//);
    }
  });

  it("the report names the project it is about (host and ref) and tells the person to stop if the panel shows another ref", () => {
    const report = describePreparation(OWNER_ID, HOSTED);
    expect(report).toContain(`host: ${REF}.supabase.co`);
    expect(report).toContain(`project ref: ${REF}`);
    expect(report).toContain(`el proyecto con project ref ${REF}`);
    expect(report).toContain("NO ejecutes la sentencia");
    expect(describePreparation(OWNER_ID, LOCAL)).toContain("stack local");
  });
});

describe("running the script (no network is reachable: every case below must stop before any request)", () => {
  const script = fileURLToPath(new URL("./bootstrap-owner.ts", import.meta.url));
  const tsx = fileURLToPath(new URL("../node_modules/.bin/tsx", import.meta.url));
  const base = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", SUPABASE_SECRET_KEY: "sb_secret_dummy_not_a_real_key", PLATFORM_OWNER_USER_ID: OWNER_ID };
  const run = (extra: Record<string, string>) =>
    spawnSync(tsx, [script], { env: { ...base, ...extra } as unknown as NodeJS.ProcessEnv, encoding: "utf8", timeout: 60_000 });

  it("without the confirmation it prints no statement and exits with an error", () => {
    const result = run({ NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co` });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(EXPECTED_PROJECT_VARIABLE);
    expect(result.stdout).not.toContain("insert into");
    expect(result.stderr).not.toContain(REF); // the detected project is not offered to be copied back
  });

  it("with a different project ref it refuses and prints no statement", () => {
    const result = run({ NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`, [EXPECTED_PROJECT_VARIABLE]: OTHER_REF });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/NO coincide/);
    expect(result.stdout).not.toContain("insert into");
  });

  it("with an address it cannot identify it refuses and prints no statement", () => {
    const result = run({ NEXT_PUBLIC_SUPABASE_URL: "https://auth.example.com", [EXPECTED_PROJECT_VARIABLE]: REF });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/No se puede determinar con certeza/);
    expect(result.stdout).not.toContain("insert into");
  });

  it("never prints the key, in any of these cases", () => {
    const result = run({ NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`, [EXPECTED_PROJECT_VARIABLE]: OTHER_REF });
    expect(result.stdout + result.stderr).not.toContain("sb_secret_dummy");
  });
});

describe("source-level limits of the script", () => {
  const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");
  const files = { cli: read("./bootstrap-owner.ts"), core: read("./bootstrap-owner-core.ts") };
  const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  it.each(Object.entries(files))("%s makes no user, password or factor change and runs no SQL", (_name, source) => {
    for (const forbidden of [/createUser|updateUserById|deleteUser|generateLink|mfa\./, /\bpg\b|from "pg"|psql|child_process/]) {
      expect(code(source)).not.toMatch(forbidden);
    }
  });
});
