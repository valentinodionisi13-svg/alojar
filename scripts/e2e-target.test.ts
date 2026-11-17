import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { isProductionHost, resolveE2eTarget } from "../e2e/target-guard";

const KEY = "publishable-key-for-tests";
const URL_VAR = "NEXT_PUBLIC_SUPABASE_URL";
const KEY_VAR = "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY";
const PROD_SUPABASE = "eghvgpkjcjdfhjpoiftl.supabase.co";

const env = (url: string | undefined, extra: Record<string, string | undefined> = {}) => ({ [URL_VAR]: url, [KEY_VAR]: KEY, ...extra });
const refused = (variables: Record<string, string | undefined>) => () => resolveE2eTarget(variables);

describe("the target must be given explicitly", () => {
  it("refuses when nothing is set (no default may point to a real project)", () => {
    expect(refused({})).toThrow(/E2E refused: set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
  });
  it("refuses when the URL is missing", () => {
    expect(refused({ [KEY_VAR]: KEY })).toThrow(/E2E refused/);
    expect(refused(env(""))).toThrow(/E2E refused/);
  });
  it("refuses when the credentials (key) are missing", () => {
    expect(refused({ [URL_VAR]: "http://127.0.0.1:54321" })).toThrow(/E2E refused/);
    expect(refused({ [URL_VAR]: "http://127.0.0.1:54321", [KEY_VAR]: "" })).toThrow(/E2E refused/);
  });
  it("refuses a URL or key with spaces or line breaks", () => {
    expect(refused(env(" http://127.0.0.1:54321"))).toThrow(/spaces/);
    expect(refused(env("http://127.0.0.1:54321\n"))).toThrow(/spaces/);
    expect(refused({ [URL_VAR]: "http://127.0.0.1:54321", [KEY_VAR]: "a b" })).toThrow(/spaces/);
  });
  it("refuses a URL that is not a URL", () => {
    expect(refused(env("not-a-url"))).toThrow(/not a valid URL/);
    expect(refused(env("127.0.0.1:54321"))).toThrow(/E2E refused/);
  });
});

describe("production is always refused, and nothing can allow it", () => {
  const production = [
    "https://lagunear.com.ar",
    "https://www.lagunear.com.ar",
    "https://app.lagunear.com.ar",
    "https://admin.lagunear.com.ar",
    "https://cuenta.lagunear.com.ar",
    "https://un-alojamiento.lagunear.com.ar",
    "https://a.b.lagunear.com.ar",
    "HTTPS://LAGUNEAR.COM.AR",
    "https://lagunear.com.ar.",
    "https://lagunear.com.ar:443",
    `https://${PROD_SUPABASE}`,
    `https://x.${PROD_SUPABASE}`,
    `https://${PROD_SUPABASE.toUpperCase()}`,
  ];
  it.each(production)("refuses %s", (url) => {
    expect(refused(env(url))).toThrow(/production host/);
  });
  it.each(production)("refuses %s even when E2E_ALLOWED_HOST names it", (url) => {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
    expect(refused(env(url, { E2E_ALLOWED_HOST: host }))).toThrow(/production host/);
  });
  it("refuses an E2E_ALLOWED_HOST that is a production host, even for an unrelated URL", () => {
    expect(refused(env("https://staging.example.com", { E2E_ALLOWED_HOST: "lagunear.com.ar" }))).toThrow(/production/);
    expect(refused(env("https://staging.example.com", { E2E_ALLOWED_HOST: "app.lagunear.com.ar" }))).toThrow(/production/);
  });
  it("recognizes production hosts exactly, subdomains included, and nothing that merely looks like them", () => {
    for (const host of ["lagunear.com.ar", "a.lagunear.com.ar", "A.LAGUNEAR.COM.AR", "lagunear.com.ar.", PROD_SUPABASE, `x.${PROD_SUPABASE}`]) {
      expect(isProductionHost(host), host).toBe(true);
    }
    for (const host of ["lagunear.com.ar.evil.com", "evil-lagunear.com.ar", "xlagunear.com.ar", "lagunear.com", "localhost", "127.0.0.1"]) {
      expect(isProductionHost(host), host).toBe(false);
    }
  });
});

describe("look-alike and misleading addresses are refused", () => {
  it.each([
    "http://localhost.evil.com",
    "http://127.0.0.1.nip.io:54321",
    "http://evil-localhost:54321",
    "https://lagunear.com.ar.evil.com",
    "https://evil-lagunear.com.ar",
    "http://localhost.:54321",
    "http://127.0.0.2:54321",
    "http://0.0.0.0:54321",
    "http://[::1]:54321",
    "http://10.0.0.5:54321",
  ])("refuses %s", (url) => {
    expect(refused(env(url))).toThrow(/E2E refused/);
  });
  it("refuses credentials in the URL, including the trick that hides production behind a local-looking name", () => {
    expect(refused(env(`http://127.0.0.1@${PROD_SUPABASE}`))).toThrow(/E2E refused/);
    expect(refused(env("http://user:pass@127.0.0.1:54321"))).toThrow(/credentials/);
    expect(refused(env("http://localhost:54321@evil.com"))).toThrow(/E2E refused/);
  });
  it("refuses other schemes, and addresses with a path, query or fragment", () => {
    expect(refused(env("ftp://127.0.0.1:54321"))).toThrow(/scheme/);
    expect(refused(env("file:///etc/passwd"))).toThrow(/E2E refused/);
    expect(refused(env("http://127.0.0.1:54321/rest/v1"))).toThrow(/bare address/);
    expect(refused(env("http://127.0.0.1:54321/?x=1"))).toThrow(/bare address/);
    expect(refused(env("http://127.0.0.1:54321/#x"))).toThrow(/bare address/);
  });
});

describe("local addresses", () => {
  it.each([
    ["http://127.0.0.1:54321", "http://127.0.0.1:54321"],
    ["http://localhost:54321", "http://localhost:54321"],
    ["http://localhost", "http://localhost"],
    ["https://localhost:8443", "https://localhost:8443"],
    ["http://LOCALHOST:54321/", "http://localhost:54321"],
    ["http://127.1:54321", "http://127.0.0.1:54321"], // the URL parser normalizes it to 127.0.0.1
  ])("accepts %s", (url, expected) => {
    expect(resolveE2eTarget(env(url))).toEqual({ url: expected, key: KEY });
  });
  it("accepts exactly what the CI sets (the local stack at 127.0.0.1:54321 and its key)", () => {
    expect(resolveE2eTarget({ [URL_VAR]: "http://127.0.0.1:54321", [KEY_VAR]: "a-key-from-supabase-status" })).toEqual({ url: "http://127.0.0.1:54321", key: "a-key-from-supabase-status" });
  });
});

describe("a remote host needs an explicit, validated authorization", () => {
  const remote = "https://disposable-db.example.com";
  it("refuses a remote host that was not authorized", () => {
    expect(refused(env(remote))).toThrow(/neither localhost nor 127\.0\.0\.1/);
  });
  it("refuses a remote host when E2E_ALLOWED_HOST names a different one", () => {
    expect(refused(env(remote, { E2E_ALLOWED_HOST: "another.example.com" }))).toThrow(/neither localhost/);
    expect(refused(env(remote, { E2E_ALLOWED_HOST: "example.com" }))).toThrow(/neither localhost/);
  });
  it("accepts the one remote host that is named, over https", () => {
    expect(resolveE2eTarget(env(remote, { E2E_ALLOWED_HOST: "disposable-db.example.com" }))).toEqual({ url: remote, key: KEY });
  });
  it("refuses an authorized remote host reached over plain http", () => {
    expect(refused(env("http://disposable-db.example.com", { E2E_ALLOWED_HOST: "disposable-db.example.com" }))).toThrow(/https/);
  });
  it.each([
    ["with a scheme", "https://disposable-db.example.com"],
    ["with a port", "disposable-db.example.com:443"],
    ["with a path", "disposable-db.example.com/x"],
    ["with a wildcard", "*.example.com"],
    ["in uppercase", "Disposable-DB.example.com"],
    ["with a trailing dot", "disposable-db.example.com."],
    ["with an underscore", "disposable_db.example.com"],
    ["as an IP address", "203.0.113.7"],
    ["without a dot", "disposable"],
    ["with a space", "disposable-db.example.com "],
  ])("refuses an E2E_ALLOWED_HOST %s", (_name, value) => {
    expect(refused(env(remote, { E2E_ALLOWED_HOST: value }))).toThrow(/E2E refused/);
  });
  // The URL below matches the authorized host exactly, so only the validation of E2E_ALLOWED_HOST itself can refuse it.
  it.each([
    ["a trailing dot", "https://disposable-db.example.com.", "disposable-db.example.com."],
    ["an IP address", "https://203.0.113.7", "203.0.113.7"],
    ["an underscore", "https://disposable_db.example.com", "disposable_db.example.com"],
    ["a single label", "https://disposable", "disposable"],
  ])("refuses an authorized host with %s, even when the URL matches it exactly", (_name, url, allowed) => {
    expect(refused(env(url, { E2E_ALLOWED_HOST: allowed }))).toThrow(/E2E_ALLOWED_HOST must be a plain lowercase hostname/);
  });
  it("does not need E2E_ALLOWED_HOST for localhost, and ignores an empty one", () => {
    expect(resolveE2eTarget(env("http://localhost:54321", { E2E_ALLOWED_HOST: "" })).url).toBe("http://localhost:54321");
  });
});

describe("playwright.config.ts applies the guard and never adopts a running server", () => {
  const configPath = fileURLToPath(new URL("../playwright.config.ts", import.meta.url));

  // The config refuses a process that holds credentials, so it is always loaded in an environment with only what the test sets
  // (never the real one of whoever runs the tests, which may well have some).
  async function loadConfig(variables: Record<string, string | undefined>) {
    const saved = { ...process.env };
    for (const name of Object.keys(process.env)) delete process.env[name];
    for (const [name, value] of Object.entries(variables)) if (value !== undefined) process.env[name] = value;
    try {
      vi.resetModules();
      return (await import("../playwright.config")).default as { webServer: { command: string; reuseExistingServer: boolean; env: Record<string, string> } };
    } finally {
      for (const name of Object.keys(process.env)) delete process.env[name];
      Object.assign(process.env, saved);
    }
  }

  it("refuses to load with no variables, with production, and with look-alikes", async () => {
    await expect(loadConfig({})).rejects.toThrow(/E2E refused/);
    await expect(loadConfig(env(`https://${PROD_SUPABASE}`))).rejects.toThrow(/production host/);
    await expect(loadConfig(env("https://app.lagunear.com.ar"))).rejects.toThrow(/production host/);
    await expect(loadConfig(env("http://localhost.evil.com"))).rejects.toThrow(/E2E refused/);
    await expect(loadConfig(env("https://lagunear.com.ar", { E2E_ALLOWED_HOST: "lagunear.com.ar" }))).rejects.toThrow(/production host/);
    await expect(loadConfig(env("https://disposable-db.example.com"))).rejects.toThrow(/neither localhost/);
  });

  it.each([
    ["127.0.0.1", env("http://127.0.0.1:54321")],
    ["localhost", env("http://localhost:54321")],
    ["an authorized remote host", env("https://disposable-db.example.com", { E2E_ALLOWED_HOST: "disposable-db.example.com" })],
  ])("with %s it never reuses an existing server, and starts the app against that address only", async (_name, variables) => {
    const config = await loadConfig(variables);
    expect(config.webServer.reuseExistingServer).toBe(false);
    expect(config.webServer.env.NEXT_PUBLIC_SUPABASE_URL).toBe(new URL(variables[URL_VAR] as string).origin);
    // The server is started by the launcher (e2e/start-server.ts), which builds its environment from nothing.
    expect(config.webServer.command).toMatch(/e2e\/start-server\.ts/);
  });

  it("holds no default address and no key, and does not reuse servers (source check)", () => {
    const source = readFileSync(configPath, "utf8").replace(/^\s*\/\/.*$/gm, "");
    expect(source).not.toMatch(/supabase\.co/);
    expect(source).not.toMatch(/lagunear/);
    expect(source).not.toMatch(/sb_publishable_|eyJ/);
    expect(source).not.toMatch(/reuseExistingServer:\s*true/);
    expect(source).not.toMatch(/process\.env\.NEXT_PUBLIC_SUPABASE\w*\s*\?\?/);
    expect(source).toMatch(/resolveE2eTarget\(process\.env\)/);
  });
});

describe("the test-data loaders refuse to run on a database with real data", () => {
  // Static shape only. What really happens when a guard fails, with psql carrying on after the error, and what each loader
  // does to real, test and related data is proved against a real PostgreSQL by supabase/tests/seed_guards.sh (run by
  // `npm run test:db`).
  const names = ["e2e/seed.sql", "e2e/teardown.sql", "demo/seed.sql", "demo/teardown.sql"] as const;
  const sql = (name: string) => readFileSync(fileURLToPath(new URL(`../supabase/${name}`, import.meta.url)), "utf8");
  const statements = (source: string) => source.replace(/^\s*--.*$/gm, "").trim();
  const block = (source: string, name: string) => {
    const start = source.indexOf(`-- >>> ${name}`);
    const end = source.indexOf(`-- <<< ${name}`);
    expect(start, `${name} start`).toBeGreaterThan(-1);
    expect(end, `${name} end`).toBeGreaterThan(start);
    return source.slice(source.indexOf("\n", start) + 1, end);
  };

  it.each(names)("%s is a single transaction that begins before the guard and commits last", (name) => {
    const body = statements(sql(name));
    expect(body).toMatch(/^begin;/);
    expect(body).toMatch(/\ncommit;$/);
    expect(body.match(/^begin;/gm)).toHaveLength(1);
    expect(body.match(/^commit;/gm)).toHaveLength(1);
    expect(body).not.toMatch(/^rollback/m);
    // A guard that is caught and swallowed would let the rest run.
    expect(body).not.toMatch(/\bexception\s+when\b/i);
    // Nothing may be disabled to make a delete pass.
    expect(body).not.toMatch(/session_replication_role|disable\s+trigger|alter\s+table|truncate|set\s+constraints/i);
  });

  it("the identity block is the same text in the four loaders", () => {
    const [first, ...others] = names.map((name) => block(sql(name), "test-data identity"));
    expect(first.length).toBeGreaterThan(500);
    for (const other of others) expect(other).toBe(first);
  });

  it("the cleanup block is the same text in the four loaders, apart from the scope", () => {
    const blocks = names.map((name) => block(sql(name), "remove test data of one scope"));
    const normalized = blocks.map((text) => text.replace(/s constant text := '(e2e|demo)';/, "s constant text := '<scope>';"));
    for (const other of normalized) expect(other).toBe(normalized[0]);
    expect(blocks.map((text) => /s constant text := '(\w+)'/.exec(text)?.[1])).toEqual(["e2e", "e2e", "demo", "demo"]);
  });

  it("test data is identified by the server-only marker AND the reserved address, never by a name alone", () => {
    const identity = block(sql("e2e/seed.sql"), "test-data identity");
    expect(identity).toContain("raw_app_meta_data ->> 'test_data'");
    expect(identity).not.toContain("raw_user_meta_data"); // a person can write that one
    expect(identity).toContain(".invalid");
    // The slug is only a first filter: an organization also needs members or invitations, all of them test data.
    expect(identity).toMatch(/exists \(select 1 from public\.memberships/);
    expect(identity).toMatch(/not exists \(select 1 from public\.memberships/);
    expect(identity).toMatch(/not exists \(select 1 from public\.invitations/);
    expect(identity).toContain("refusing to run");
  });

  it.each(names)("%s never deletes or lists organizations, users or owners by name", (name) => {
    const body = statements(sql(name));
    expect(body).not.toMatch(/delete from public\.organizations\s+where\s+slug/i);
    expect(body).not.toMatch(/delete from auth\.users\s+where\s+email/i);
    expect(body).not.toMatch(/delete from public\.platform_owner\s+where\s+user_id in \(select id from auth\.users/i);
    for (const match of body.matchAll(/delete from (public\.organizations|auth\.users)[^;]*;/gi)) {
      expect(match[0]).toMatch(/any \(ids\)|sg_test_users/);
    }
  });

  it("only the e2e loaders look at the platform owner, and they require an e2e test user", () => {
    for (const name of ["e2e/seed.sql", "e2e/teardown.sql"] as const) {
      expect(block(sql(name), "e2e platform-owner guard")).toMatch(/t\.scope = 'e2e'/);
    }
    for (const name of ["demo/seed.sql", "demo/teardown.sql"] as const) expect(sql(name)).not.toContain("e2e platform-owner guard");
  });

  it("the cleanup removes bookings before anything they depend on, and refuses when payments exist", () => {
    const cleanup = block(sql("e2e/teardown.sql"), "remove test data of one scope");
    const order = ["from public.payments", "delete from public.payment_links", "delete from public.unit_occupancy", "delete from public.bookings", "delete from public.organizations", "delete from auth.users"].map((text) => cleanup.indexOf(text));
    expect(order.every((position) => position > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(cleanup).toContain("payments are immutable");
  });
});
