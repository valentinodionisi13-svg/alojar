import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertLocalDatabaseUrl,
  assertLocalSupabaseUrl,
  buildLocalDatabaseUrl,
  isLocalHostname,
  LocalOnlyError,
  parseLocalDatabaseUrl,
} from "./lib/local-only";

const ROOT = join(__dirname, "..");
const TSX = join(ROOT, "node_modules", ".bin", "tsx");
// What scripts/lib/local-db-url.sh prints instead of a real URL when it refuses: loopback, port 1, nothing listens there.
const REFUSED_URL = "postgres://127.0.0.1:1/refused?hostaddr=127.0.0.1";

describe("assertLocalSupabaseUrl", () => {
  it.each(["http://127.0.0.1:54321", "http://localhost:54321", "http://[::1]:54321", "https://localhost"])("accepts %s", (url) => {
    expect(() => assertLocalSupabaseUrl(url)).not.toThrow();
  });

  it.each([
    ["a hosted project", "https://abcdefghijklmnopqrst.supabase.co"],
    ["the production project", "https://eghvgpkjcjdfhjpoiftl.supabase.co"],
    ["the production site", "https://app.lagunear.com.ar"],
    ["a look-alike of localhost", "http://localhost.example.com"],
    ["a look-alike prefix", "http://127.0.0.1.example.com"],
    ["another 127.x address", "http://127.0.0.2:54321"],
    ["an internal address", "http://10.0.0.5:54321"],
    ["a trailing-dot host", "http://localhost.:54321"],
    ["credentials that hide the real host", "http://localhost@abcdefghijklmnopqrst.supabase.co"],
    ["credentials", "http://user:pass@localhost:54321"],
    ["a path", "http://localhost:54321/rest/v1"],
    ["a query", "http://localhost:54321/?host=remote.example.com"],
    ["a non-http scheme", "ftp://localhost"],
  ])("refuses %s", (_label, url) => {
    expect(() => assertLocalSupabaseUrl(url)).toThrow(LocalOnlyError);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["not a URL", "not a url"],
    ["only spaces", "   "],
    ["trailing space", "http://localhost:54321 "],
    ["a line break", "http://localhost:54321\n"],
    ["no scheme", "localhost:54321"],
  ])("refuses a value that is %s", (_label, value) => {
    expect(() => assertLocalSupabaseUrl(value)).toThrow(LocalOnlyError);
  });
});

describe("assertLocalDatabaseUrl", () => {
  it.each([
    "postgres://postgres:postgres@localhost:5432/postgres",
    "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    "postgres://postgres:postgres@[::1]:5432/postgres",
    "postgres://postgres:postgres@localhost:5432/postgres?sslmode=disable",
  ])("accepts %s", (url) => {
    expect(() => assertLocalDatabaseUrl(url)).not.toThrow();
  });

  it.each([
    ["a hosted pooler", "postgres://postgres.abcdefghijklmnopqrst:secret@aws-0-sa-east-1.pooler.supabase.com:6543/postgres"],
    ["a hosted direct host", "postgres://postgres:secret@db.abcdefghijklmnopqrst.supabase.co:5432/postgres"],
    ["the production project", "postgres://postgres:secret@db.eghvgpkjcjdfhjpoiftl.supabase.co:5432/postgres"],
    ["a look-alike", "postgres://postgres:postgres@localhost.example.com:5432/postgres"],
    ["several hosts, one of them remote", "postgres://postgres:postgres@localhost,db.example.com:5432/postgres"],
    ["no host (unix socket / PGHOST)", "postgres:///postgres"],
    ["a host override in the query", "postgres://postgres:postgres@localhost:5432/postgres?host=db.example.com"],
    ["an address override in the query", "postgres://postgres:postgres@localhost:5432/postgres?hostaddr=203.0.113.9"],
    ["a service override in the query", "postgres://postgres:postgres@localhost:5432/postgres?service=remote"],
    ["a non-postgres scheme", "mysql://root:root@localhost:3306/db"],
    ["an http URL", "http://localhost:5432"],
  ])("refuses %s", (_label, url) => {
    expect(() => assertLocalDatabaseUrl(url)).toThrow(LocalOnlyError);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["not a URL", "postgres"],
    ["with a space", "postgres://postgres:pass word@localhost:5432/postgres"],
  ])("refuses a value that is %s", (_label, value) => {
    expect(() => assertLocalDatabaseUrl(value)).toThrow(LocalOnlyError);
  });

  it("refuses libpq variables that can redirect a local-looking URL", () => {
    const url = "postgres://postgres:postgres@localhost:5432/postgres";
    for (const name of ["PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"]) {
      expect(() => assertLocalDatabaseUrl(url, "x", { [name]: "anything" })).toThrow(LocalOnlyError);
    }
    expect(() => assertLocalDatabaseUrl(url, "x", { PGHOSTADDR: "" })).not.toThrow();
  });

  it("never echoes the password or the full URL in the error", () => {
    const secret = "S3cretPassw0rd";
    try {
      assertLocalDatabaseUrl(`postgres://postgres:${secret}@db.abcdefghijklmnopqrst.supabase.co:5432/postgres`);
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).not.toContain(secret);
      expect(message).toContain("db.abcdefghijklmnopqrst.supabase.co");
    }
  });
});

describe("parseLocalDatabaseUrl / buildLocalDatabaseUrl: the URLs psql uses are rebuilt, never cut out of a string", () => {
  const ok = "postgres://postgres:postgres@localhost:5432/postgres";

  it("takes a normal local URL apart and rebuilds it", () => {
    const parts = parseLocalDatabaseUrl(ok);
    expect(parts).toEqual({ scheme: "postgres", userinfo: "postgres:postgres", hostPort: "localhost:5432", database: "postgres", query: "" });
    expect(buildLocalDatabaseUrl(parts, "postgres")).toBe(ok);
    expect(buildLocalDatabaseUrl(parts, "alojar_test")).toBe("postgres://postgres:postgres@localhost:5432/alojar_test");
  });

  it("keeps the allowed options, the percent-encoded password, the port and IPv6", () => {
    const parts = parseLocalDatabaseUrl("postgresql://app:p%40ss%2Fw@[::1]:54322/postgres?sslmode=disable&connect_timeout=5");
    expect(parts).toEqual({ scheme: "postgresql", userinfo: "app:p%40ss%2Fw", hostPort: "[::1]:54322", database: "postgres", query: "sslmode=disable&connect_timeout=5" });
    expect(buildLocalDatabaseUrl(parts, "alojar_test")).toBe("postgresql://app:p%40ss%2Fw@[::1]:54322/alojar_test?sslmode=disable&connect_timeout=5");
  });

  it("handles a URL without credentials or port", () => {
    const parts = parseLocalDatabaseUrl("postgres://localhost/postgres");
    expect(buildLocalDatabaseUrl(parts, "x_1")).toBe("postgres://localhost/x_1");
  });

  it.each([
    ["no database name", "postgres://postgres:postgres@localhost:5432"],
    ["a trailing slash and no database name", "postgres://postgres:postgres@localhost:5432/"],
    ["a loopback address and no database name", "postgres://127.0.0.1:54322"],
    ["only options and no database name", "postgres://postgres:postgres@localhost:5432?sslmode=disable"],
  ])("refuses a local URL with %s, and says what to fix", (_label, url) => {
    expect(() => parseLocalDatabaseUrl(url)).toThrow(LocalOnlyError);
    expect(() => parseLocalDatabaseUrl(url)).toThrow(/names no database.*postgres:\/\/postgres:postgres@localhost:5432\/postgres/);
  });

  it.each([
    ["an extra path segment", "postgres://postgres:postgres@localhost:5432/postgres/extra"],
    ["a hyphen in the name", "postgres://postgres:postgres@localhost:5432/my-db"],
    ["a percent-encoded slash", "postgres://postgres:postgres@localhost:5432/a%2Fb"],
    ["a space in the name", "postgres://postgres:postgres@localhost:5432/a%20b"],
  ])("refuses a database name with %s", (_label, url) => {
    expect(() => parseLocalDatabaseUrl(url)).toThrow(/database name may only have/);
  });

  it.each([
    ["a remote host", "postgres://postgres:secret@db.abcdefghijklmnopqrst.supabase.co:5432/postgres"],
    ["a remote host with no database", "postgres://postgres:secret@db.abcdefghijklmnopqrst.supabase.co:5432"],
    ["a host override", "postgres://postgres:postgres@localhost:5432/postgres?host=db.example.com"],
    ["no value at all", ""],
  ])("still refuses %s", (_label, url) => {
    expect(() => parseLocalDatabaseUrl(url)).toThrow(LocalOnlyError);
  });

  it("refuses a libpq redirect in the environment", () => {
    expect(() => parseLocalDatabaseUrl(ok, "x", { PGHOSTADDR: "203.0.113.9" })).toThrow(/PGHOSTADDR/);
  });

  it.each(["", "a/b", "a?host=remote.example.com", "a@evil.com", "a b", "a;drop", "a-b", "../x", "a#b"])("buildLocalDatabaseUrl refuses the database name %j", (name) => {
    expect(() => buildLocalDatabaseUrl(parseLocalDatabaseUrl(ok), name)).toThrow(LocalOnlyError);
  });

  it("whatever name is rebuilt, the destination never changes", () => {
    const parts = parseLocalDatabaseUrl("postgres://u:p@127.0.0.1:54322/postgres");
    for (const name of ["postgres", "alojar_test", "sg123_e2e_base", "A_1"]) {
      const rebuilt = new URL(buildLocalDatabaseUrl(parts, name));
      expect([rebuilt.hostname, rebuilt.port, rebuilt.username, rebuilt.password]).toEqual(["127.0.0.1", "54322", "u", "p"]);
      expect(isLocalHostname(rebuilt.hostname)).toBe(true);
    }
  });

  it("never echoes the password when it refuses", () => {
    expect(() => parseLocalDatabaseUrl("postgres://postgres:S3cretPassw0rd@localhost:5432")).toThrow(/^(?![\s\S]*S3cretPassw0rd)/);
  });
});

describe("scripts/lib/local-db-url.sh (the bash side of the same rule)", () => {
  const load = (url: string, then: string) => run("bash", ["-c", `. scripts/lib/local-db-url.sh; local_db_load "$U" && ${then}`], { U: url });

  it("rebuilds the URL of another database from the validated parts", () => {
    const result = load("postgres://app:pw@127.0.0.1:54322/postgres?sslmode=disable", 'echo "$DB_ADMIN"; local_db_url alojar_test');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split("\n")).toEqual(["postgres", "postgres://app:pw@127.0.0.1:54322/alojar_test?sslmode=disable"]);
  });

  it("works without credentials", () => {
    const result = load("postgres://localhost:5432/postgres", "local_db_url x");
    expect(result.stdout.trim()).toBe("postgres://localhost:5432/x");
  });

  it.each([
    ["a local URL with no database name", "postgres://postgres:postgres@localhost:5432", /names no database/],
    ["a remote URL", "postgres://postgres:secret@db.abcdefghijklmnopqrst.supabase.co:5432/postgres", /not a local address/],
    ["an empty URL", "", /not set/],
  ])("refuses %s", (_label, url, message) => {
    const result = load(url, "echo SHOULD-NOT-RUN");
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain("SHOULD-NOT-RUN");
    expect(result.stderr).toMatch(message);
    expect(result.stderr).not.toContain("secret");
  });

  it.each(["", "a/b", "a?host=x", "a b", "x;y", "a@b"])("local_db_url %j fails and prints the refusal URL, never the name, never an empty value", (name) => {
    const result = run("bash", ["-c", `. scripts/lib/local-db-url.sh; local_db_load "$U" && local_db_url "$N"`], { U: "postgres://app:SeCr3tPw@localhost:5432/postgres", N: name });
    expect(result.status).not.toBe(0);
    expect(result.stdout.trim()).toBe(REFUSED_URL);
    // The error is clear and shows neither the rejected name nor the credentials.
    expect(result.stderr).toContain("invalid database name");
    expect(result.stderr).not.toContain("SeCr3tPw");
    if (name !== "") expect(result.stderr).not.toContain(name);
    expect(result.stdout).not.toContain("SeCr3tPw");
  });

  it("local_db_url fails closed when nothing was loaded", () => {
    const result = run("bash", ["-c", ". scripts/lib/local-db-url.sh; local_db_url alojar_test"], {});
    expect(result.status).not.toBe(0);
    expect(result.stdout.trim()).toBe(REFUSED_URL);
    expect(result.stderr).toContain("local_db_load was not run");
  });

  it("the refusal URL is loopback port 1 and states every place libpq could take the destination from", () => {
    const url = new URL(REFUSED_URL);
    expect([url.hostname, url.port, url.username, url.password]).toEqual(["127.0.0.1", "1", "", ""]);
    expect(url.searchParams.get("hostaddr")).toBe("127.0.0.1"); // PGHOSTADDR cannot override an explicit hostaddr
    expect(readFileSync(join(ROOT, "scripts/lib/local-db-url.sh"), "utf8")).toContain(`REFUSED_DB_URL="${REFUSED_URL}"`);
    expect(readFileSync(join(ROOT, "scripts/lib/local-db-url.sh"), "utf8")).not.toContain("refused.invalid");
  });

  it("the refusal URL is the same whatever PostgreSQL variables the shell holds (PGHOST, PGPORT, PGSERVICE cannot redirect it)", () => {
    const result = run("bash", ["-c", `. scripts/lib/local-db-url.sh; local_db_url "a/b"`], { PGHOST: "db.example.com", PGPORT: "6543", PGSERVICE: "remote", PGHOSTADDR: "203.0.113.9" });
    expect(result.status).not.toBe(0);
    expect(result.stdout.trim()).toBe(REFUSED_URL);
  });

  it("every path of local_db_url prints something, and what it prints is either a rebuilt local URL or the refusal URL", () => {
    const source = readFileSync(join(ROOT, "scripts/lib/local-db-url.sh"), "utf8");
    const body = source.slice(source.indexOf("local_db_url() {"));
    expect(body.match(/echo "\$REFUSED_DB_URL"/g)).toHaveLength(2); // invalid name, not loaded
    expect(body).not.toMatch(/echo ""|echo\s*$/m); // no empty output
    expect(body).not.toMatch(/\$\{?1\}?\s*"?\s*$/m); // the argument is never printed on its own (the original value never comes back)
  });
});

// The scripts themselves: the guard must stop them BEFORE any connection is attempted.
function run(command: string, args: string[], env: Record<string, string>, extra: { cwd?: string } = {}) {
  return spawnSync(command, args, {
    cwd: extra.cwd ?? ROOT,
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
    timeout: 60_000,
  });
}

describe("scripts/seed-dev-user.ts", () => {
  const base = { SUPABASE_SECRET_KEY: "sb_secret_dummy_not_a_real_key" };

  it.each([
    ["a hosted project", "https://abcdefghijklmnopqrst.supabase.co"],
    ["the production project", "https://eghvgpkjcjdfhjpoiftl.supabase.co"],
    ["an invalid URL", "not a url"],
  ])("refuses %s before any request", (_label, url) => {
    const result = run(TSX, ["scripts/seed-dev-user.ts", "someone@e2e.invalid"], { ...base, NEXT_PUBLIC_SUPABASE_URL: url });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Local-only guard refused");
    expect(result.stdout).not.toContain("contraseña");
  });

  it("still reports a missing variable as before", () => {
    const result = run(TSX, ["scripts/seed-dev-user.ts", "someone@e2e.invalid"], base);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Set NEXT_PUBLIC_SUPABASE_URL");
  });

  it("lets a local URL through the guard (the connection itself then fails: nothing listens on that port)", () => {
    const result = run(TSX, ["scripts/seed-dev-user.ts", "someone@e2e.invalid"], { ...base, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9" });
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain("Local-only guard refused");
  });
});

describe("scripts/test-db.sh and supabase/tests/seed_guards.sh", () => {
  // A fake psql first in PATH records any call: the guard must refuse before psql is ever reached.
  function withFakePsql<T>(fn: (env: Record<string, string>, marker: string) => T): T {
    const dir = mkdtempSync(join(tmpdir(), "local-only-"));
    const marker = join(dir, "psql-called");
    writeFileSync(join(dir, "psql"), `#!/bin/sh\necho called >> "${marker}"\nexit 1\n`);
    chmodSync(join(dir, "psql"), 0o755);
    try {
      return fn({ PATH: `${dir}:${process.env.PATH ?? ""}` }, marker);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it.each([
    ["a hosted pooler", "postgres://postgres.abcdefghijklmnopqrst:secret@aws-0-sa-east-1.pooler.supabase.com:6543/postgres"],
    ["the production project", "postgres://postgres:secret@db.eghvgpkjcjdfhjpoiftl.supabase.co:5432/postgres"],
    ["an invalid URL", "not-a-url"],
    ["a host override", "postgres://postgres:postgres@localhost:5432/postgres?host=db.example.com"],
  ])("test-db.sh refuses %s without calling psql", (_label, url) => {
    withFakePsql((env, marker) => {
      const result = run("bash", ["scripts/test-db.sh"], { ...env, DATABASE_ADMIN_URL: url });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("Local-only guard refused");
      expect(existsSync(marker)).toBe(false);
    });
  });

  it("test-db.sh refuses a libpq redirect without calling psql", () => {
    withFakePsql((env, marker) => {
      const result = run("bash", ["scripts/test-db.sh"], { ...env, PGHOSTADDR: "203.0.113.9" });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("PGHOSTADDR");
      expect(existsSync(marker)).toBe(false);
    });
  });

  it.each([
    ["a local URL", { DATABASE_ADMIN_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" }],
    ["no variable (the documented local default)", {}],
  ])("test-db.sh passes the guard with %s (psql is then reached)", (_label, vars) => {
    withFakePsql((env, marker) => {
      const result = run("bash", ["scripts/test-db.sh"], { ...env, ...vars });
      expect(result.stderr).not.toContain("Local-only guard refused");
      expect(existsSync(marker)).toBe(true);
    });
  });

  it("test-db.sh hands psql only URLs rebuilt from the validated ones (same server, only the database changes)", () => {
    const dir = mkdtempSync(join(tmpdir(), "local-only-"));
    const log = join(dir, "calls");
    const counter = join(dir, "n");
    // Succeeds on the first two calls (drop/create, then the stub) and fails on the third, so the script stops early.
    writeFileSync(
      join(dir, "psql"),
      `#!/bin/sh\necho "$1" >> "${log}"\ncase " $* " in *" -X "*) echo yes >> "${log}.x";; *) echo no >> "${log}.x";; esac\nn=$(cat "${counter}" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${counter}"\n[ "$n" -lt 3 ]\n`,
    );
    chmodSync(join(dir, "psql"), 0o755);
    try {
      const result = run("bash", ["scripts/test-db.sh"], { PATH: `${dir}:${process.env.PATH ?? ""}`, DATABASE_ADMIN_URL: "postgresql://app:p%40w@127.0.0.1:54322/postgres?sslmode=disable" });
      expect(result.status).not.toBe(0);
      expect(readFileSync(log, "utf8").trim().split("\n")).toEqual([
        "postgresql://app:p%40w@127.0.0.1:54322/postgres?sslmode=disable",
        "postgresql://app:p%40w@127.0.0.1:54322/alojar_test?sslmode=disable",
        "postgresql://app:p%40w@127.0.0.1:54322/alojar_test?sslmode=disable",
      ]);
      // Every psql call skips ~/.psqlrc (-X): a personal startup file cannot redirect the connection.
      expect(readFileSync(`${log}.x`, "utf8").trim().split("\n")).toEqual(["yes", "yes", "yes"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ["a local URL with no database name", "postgres://postgres:postgres@localhost:5432", /names no database/],
    ["a local URL with an extra path", "postgres://postgres:postgres@localhost:5432/postgres/extra", /database name may only have/],
  ])("test-db.sh and seed_guards.sh refuse %s before calling psql, and explain what to fix", (_label, url, message) => {
    withFakePsql((env, marker) => {
      for (const [command, args] of [["bash", ["scripts/test-db.sh"]], ["bash", ["supabase/tests/seed_guards.sh", url]]] as const) {
        const result = run(command, [...args], { ...env, DATABASE_ADMIN_URL: url });
        expect(result.status, args.join(" ")).not.toBe(0);
        expect(result.stderr).toMatch(message);
        expect(existsSync(marker)).toBe(false);
      }
    });
  });

  it("seed_guards.sh refuses a remote URL without calling psql", () => {
    withFakePsql((env, marker) => {
      const result = run("bash", ["supabase/tests/seed_guards.sh", "postgres://postgres:secret@db.abcdefghijklmnopqrst.supabase.co:5432/postgres"], env);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("Local-only guard refused");
      expect(existsSync(marker)).toBe(false);
    });
  });
});

// Each of these tests starts seed_guards.sh (bash + tsx) up to four times, and one of those runs makes about 40 calls to the fake
// psql. That takes 2.6 to 3.8 seconds on a development machine, close to Vitest's default limit of 5 s, and on a slower, busier CI
// runner it went over (the first run in GitHub Actions timed out at 5000 ms). The scenarios and assertions are unchanged: the only
// difference is that each of these tests is now allowed to take up to 30 seconds.
const PROCESS_TEST_TIMEOUT_MS = 30_000;

describe("supabase/tests/seed_guards.sh end to end with a fake psql (no database, nothing is executed)", () => {
  // The fake records the connection URL of every call (psql's first argument) and answers only the few queries the suite
  // needs to get past its preparation, from fixtures. Everything else succeeds silently. The suite then reports many
  // failures (there is no database behind it): that is expected and irrelevant here. What matters is where it CONNECTS.
  const FAKE_PSQL = `#!/usr/bin/env bash
printf '%s\\n' "$1" >> "$FAKE_PSQL_LOG"
sql=""; file=""; args=("$@")
for ((i = 0; i < \${#args[@]}; i++)); do
  case "\${args[$i]}" in
    -c) sql="\${args[$((i + 1))]}";;
    -f) file="\${args[$((i + 1))]}";;
  esac
done
case "$sql" in
  *"count(*) from pg_tables where schemaname in ('public', 'auth')"*) echo 25;;
  *query_to_xml*)
    for t in public.organizations public.bookings public.guests public.payments auth.users; do echo "$t 0123456789abcdef0123456789abcdef"; done
    for n in $(seq 1 20); do echo "public.fixture_$n 0123456789abcdef0123456789abcdef"; done;;
  *"@e2e.invalid"*"platform_owner"*) echo "4/2/1";;
  *"demo@demo.invalid"*) echo "1/1";;
esac
if [ -n "$file" ]; then echo "refusing to run: fixture"; fi
exit 0
`;

  function seedGuards(args: string[], env: Record<string, string> = {}) {
    const dir = mkdtempSync(join(tmpdir(), "seed-guards-fake-"));
    const log = join(dir, "urls");
    writeFileSync(join(dir, "psql"), FAKE_PSQL);
    chmodSync(join(dir, "psql"), 0o755);
    try {
      const result = run("bash", ["supabase/tests/seed_guards.sh", ...args], { PATH: `${dir}:${process.env.PATH ?? ""}`, FAKE_PSQL_LOG: log, ...env });
      const urls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
      return { result, urls };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // Written with an upper-case scheme on purpose: the validated form is lower-case, so a URL that reached psql unchanged would be
  // recognized as the original one.
  const RAW = "POSTGRES://app:pw@localhost:5432/postgres?sslmode=disable";

  it("every connection goes to the same local server, through a rebuilt URL, and never through the original one", { timeout: PROCESS_TEST_TIMEOUT_MS }, () => {
    const { urls } = seedGuards([RAW]);
    expect(urls.length).toBeGreaterThan(40); // the suite got well past its preparation: a lot of connections were observed
    expect(urls).not.toContain(RAW);
    const databases = new Set<string>();
    for (const u of urls) {
      const url = new URL(u);
      expect(url.protocol, u).toBe("postgres:");
      expect(url.hostname, u).toBe("localhost");
      expect(url.port, u).toBe("5432");
      expect(url.pathname, u).toMatch(/^\/[A-Za-z0-9_]+$/); // one database name, nothing that could change the host, port or options
      expect(url.hash, u).toBe("");
      expect([...url.searchParams.keys()].every((key) => key === "sslmode"), u).toBe(true);
      expect(url.username, u).toMatch(/^(app|sg\d+_reader)$/); // the admin role, or the unprivileged one the suite creates for itself
      databases.add(url.pathname.slice(1));
    }
    expect(databases.has("postgres")).toBe(true); // the admin database
    expect([...databases].some((name) => /^sg\d+_tpl$/.test(name))).toBe(true); // the databases the suite creates
    expect(urls.some((u) => u.startsWith("postgres://app:pw@localhost:5432/postgres?sslmode=disable"))).toBe(true);
  });

  it("an IPv6 loopback and a percent-encoded password keep the same destination in every derived URL", { timeout: PROCESS_TEST_TIMEOUT_MS }, () => {
    const { urls } = seedGuards(["postgresql://app:p%40w@[::1]:54322/postgres"]);
    expect(urls.length).toBeGreaterThan(40);
    for (const u of urls) {
      const url = new URL(u);
      expect([url.protocol, url.hostname, url.port], u).toEqual(["postgresql:", "[::1]", "54322"]);
      expect(url.pathname, u).toMatch(/^\/[A-Za-z0-9_]+$/);
      expect(url.search, u).toBe("");
    }
  });

  it("the arguments of the script cannot alter the host, the port or the options of any URL", { timeout: PROCESS_TEST_TIMEOUT_MS }, () => {
    // The second argument (template database) is the only free text the script takes besides the URL.
    const { urls } = seedGuards(["postgres://app:pw@127.0.0.1:54322/postgres", "x?host=evil.example.com&port=1/../y"]);
    expect(urls.length).toBeGreaterThan(5);
    for (const u of urls) {
      const url = new URL(u);
      expect([url.hostname, url.port], u).toEqual(["127.0.0.1", "54322"]);
      expect(url.search, u).toBe("");
      expect(u, u).not.toMatch(/evil|host=|port=/);
    }
  });

  it("PostgreSQL variables of the shell cannot move a connection: a redirecting one stops the script, a harmless one changes nothing", { timeout: PROCESS_TEST_TIMEOUT_MS }, () => {
    for (const name of ["PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"]) {
      const { result, urls } = seedGuards([RAW], { [name]: "anything" });
      expect(result.status, name).not.toBe(0);
      expect(result.stderr, name).toContain(name);
      expect(urls, name).toEqual([]); // not one connection was attempted
    }
    const { urls } = seedGuards([RAW], { PGHOST: "db.example.com", PGPORT: "6543" });
    expect(urls.length).toBeGreaterThan(40);
    for (const u of urls) expect([new URL(u).hostname, new URL(u).port], u).toEqual(["localhost", "5432"]); // the URL states both: the variables lose
  });

  it.each([
    ["a hosted project", "postgres://postgres:S3cretPw@db.abcdefghijklmnopqrst.supabase.co:5432/postgres", /not a local address/],
    ["the production project", "postgres://postgres:S3cretPw@db.eghvgpkjcjdfhjpoiftl.supabase.co:5432/postgres", /production host/],
    ["a remote host that looks local", "postgres://postgres:S3cretPw@localhost.example.com:5432/postgres", /not a local address/],
    ["a host override", "postgres://postgres:S3cretPw@localhost:5432/postgres?host=db.example.com", /could change where the connection goes/],
    ["a local URL with no database", "postgres://postgres:S3cretPw@localhost:5432", /names no database/],
    ["an invalid URL", "not-a-url", /not a valid URL/],
  ])("%s: it stops before one single connection, explains why and does not print the password", (_label, url, message) => {
    const { result, urls } = seedGuards([url]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(message);
    expect(result.stderr + result.stdout).not.toContain("S3cretPw");
    expect(urls).toEqual([]);
  });

  it("with no argument it stops with the usage message and connects nowhere", () => {
    const { result, urls } = seedGuards([]);
    expect(result.status).not.toBe(0);
    expect(urls).toEqual([]);
  });
});

// Nothing in the repository's tooling may be able to reach a hosted Supabase project.
describe("repository tooling cannot target a hosted project", () => {
  const SCANNED = ["scripts", "e2e", "supabase", ".github", "package.json", "vitest.config.ts", "playwright.config.ts"];
  // The one file that is allowed to NAME the production project: it is the deny-list that refuses it.
  const ALLOWED_TO_NAME_PRODUCTION = new Set(["e2e/target-guard.ts"]);
  const FORBIDDEN: [string, RegExp][] = [
    ["supabase link", /supabase\s+link\b/],
    ["supabase db push", /supabase\s+db\s+push\b/],
    ["supabase db reset against a remote", /db\s+reset[^\n]*--(linked|db-url)/],
    ["--linked", /--linked\b/],
    ["--db-url", /--db-url\b/],
    ["--project-ref", /--project-ref\b/],
    ["supabase migration repair", /migration\s+repair\b/],
    ["the production project reference", /eghvgpkjcjdfhjpoiftl/],
    ["a hosted Supabase host", /[a-z0-9-]+\.(supabase\.co|supabase\.com|pooler\.supabase\.com)\b/],
  ];

  function files(path: string): string[] {
    const full = join(ROOT, path);
    if (!existsSync(full)) return [];
    if (statSync(full).isFile()) return [path];
    return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
      if (["node_modules", ".next", "test-results", ".temp"].includes(entry.name)) return [];
      return files(join(path, entry.name));
    });
  }

  const own = new Set(["scripts/local-only.test.ts"]);
  const candidates = SCANNED.flatMap(files)
    .map((p) => relative(".", p))
    .filter((p) => /\.(ts|tsx|sh|sql|json|ya?ml|md|toml)$/.test(p) && !own.has(p));

  it("scans a meaningful number of files", () => {
    expect(candidates.length).toBeGreaterThan(20);
  });

  it("finds no linking, remote push or hosted-host reference", () => {
    const hits: string[] = [];
    for (const file of candidates) {
      const text = readFileSync(join(ROOT, file), "utf8");
      for (const [label, pattern] of FORBIDDEN) {
        // Refusal fixtures in unit tests and the deny-list itself may name the production project.
        if (label === "the production project reference" && (ALLOWED_TO_NAME_PRODUCTION.has(file) || /\.test\.ts$/.test(file))) continue;
        if (label === "a hosted Supabase host") {
          // Tests of the guards themselves use made-up hosts as refusal fixtures, and the CI build needs a placeholder URL.
          if (/\.test\.ts$/.test(file) || ALLOWED_TO_NAME_PRODUCTION.has(file)) continue;
          if (file === ".github/workflows/ci.yml" && !/https:\/\/(?!example\.supabase\.co)[a-z0-9-]+\.supabase\.co/.test(text)) continue;
        }
        if (pattern.test(text)) hits.push(`${file}: ${label}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("every database-writing shell script validates the URL first and derives none by cutting strings", () => {
    for (const file of ["scripts/test-db.sh", "supabase/tests/seed_guards.sh"]) {
      const text = readFileSync(join(ROOT, file), "utf8");
      const guard = text.indexOf("local_db_load");
      const firstPsql = text.search(/^\s*psql\b|\bpsql\s+"/m);
      expect(text, `${file} must source the shared helper`).toContain(". scripts/lib/local-db-url.sh");
      expect(guard, `${file} must call the guard`).toBeGreaterThan(-1);
      expect(firstPsql === -1 || guard < firstPsql, `${file} must call the guard before psql`).toBe(true);
      // The old derivation (${ADMIN_URL%/*}, ${ADMIN_URL#*://}...) is what the review found: it must not come back.
      expect(text, `${file} must not cut the URL with parameter expansion`).not.toMatch(/\$\{(ADMIN_URL|TEST_URL|BASE)[%#]/);
      // Every psql skips the user's ~/.psqlrc (-X): a personal startup file could change where it connects.
      for (const line of text.split("\n").filter((l) => /\bpsql\b\s+"/.test(l) && !l.trim().startsWith("#"))) {
        expect(line, `${file}: ${line.trim()}`).toMatch(/psql\s+"[^"]*(?:"[^"]*"[^"]*)*"\s+(?:-\S+\s+)*-X\b|psql\s+"[^"]*"\s+-X\b/);
      }
      // Every psql connects through "$ADMIN_URL" (rebuilt), "$TEST_URL" (rebuilt) or "$(url ...)" / "$target" (rebuilt).
      for (const line of text.split("\n").filter((l) => /\bpsql\b\s+"/.test(l) && !l.trim().startsWith("#"))) {
        expect(line, `${file}: ${line.trim()}`).toMatch(/psql\s+"(\$ADMIN_URL|\$TEST_URL|\$\(url "[^"]*"\)|\$target|\$\(url "\$\{?\w+\}?"\))"/);
      }
    }
    expect(readFileSync(join(ROOT, "scripts/seed-dev-user.ts"), "utf8")).toContain("assertLocalSupabaseUrl(url");
  });

  it("supabase/.temp is ignored by git", () => {
    expect(readFileSync(join(ROOT, ".gitignore"), "utf8")).toMatch(/^\/supabase\/\.temp\/?$/m);
  });
});
