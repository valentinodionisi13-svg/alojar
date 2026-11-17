/**
 * Local-only guard for tooling that writes to a database (seed scripts, database tests).
 *
 * Staging is the LOCAL Supabase stack (`supabase start`) with synthetic data (ADR 0026). Production (`alojar-dev`)
 * and every other hosted project are out of reach for these tools. The rule is an ALLOW-LIST, not a deny-list:
 * only `localhost`, `127.0.0.1` and `::1` pass, so a project that is not named anywhere (a second hosted project,
 * a new one) is refused as well. Fail closed: a missing, malformed or ambiguous value is refused and nothing
 * falls back to a default. Error messages never echo the full value (it can hold a password), only the host.
 *
 * The same logic serves TypeScript (import) and shell (`scripts/lib/local-only-cli.ts`): one implementation.
 */
import { isProductionHost } from "../../e2e/target-guard";

export class LocalOnlyError extends Error {
  override name = "LocalOnlyError";
}

/** Exact match only: no other 127.x address, no trailing dot, no look-alike such as localhost.example.com. */
const LOCAL_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Connection-string options that cannot change where the connection goes. Anything else (host, hostaddr, service...) is refused. */
const HARMLESS_DATABASE_OPTIONS: ReadonlySet<string> = new Set(["sslmode", "connect_timeout", "application_name"]);
/** libpq variables that can redirect a connection even when the URL says localhost (PGHOSTADDR wins over the host name). */
const LIBPQ_REDIRECTS = ["PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"] as const;

function refuse(what: string, reason: string): never {
  throw new LocalOnlyError(`Local-only guard refused ${what}: ${reason}`);
}

function parse(what: string, raw: string | undefined): URL {
  if (raw === undefined || raw === "") return refuse(what, "it is not set. Nothing defaults to a real project.");
  if (raw !== raw.trim() || /\s/.test(raw)) return refuse(what, "it must not contain spaces or line breaks.");
  try {
    return new URL(raw);
  } catch {
    return refuse(what, "it is not a valid URL.");
  }
}

function assertLocalHost(what: string, url: URL): void {
  const host = url.hostname;
  if (isProductionHost(host)) refuse(what, `${host} is a production host.`);
  if (!LOCAL_HOSTNAMES.has(host)) {
    refuse(what, `${host === "" ? "(no host)" : host} is not a local address. Only localhost, 127.0.0.1 and ::1 are accepted. Start the local stack with "supabase start".`);
  }
}

/** The Supabase API URL used by a script (NEXT_PUBLIC_SUPABASE_URL). Returns its origin. */
export function assertLocalSupabaseUrl(raw: string | undefined, what = "the Supabase URL"): string {
  const url = parse(what, raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") refuse(what, `the scheme ${url.protocol} is not accepted (only http or https).`);
  if (url.username || url.password) refuse(what, "it must not carry credentials.");
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) refuse(what, "it must be a bare address (no path, query or fragment).");
  assertLocalHost(what, url);
  return url.origin;
}

/** True for the three local host names (exact match, as the URL parser serializes them). Used by tools that must tell "local" from "hosted". */
export function isLocalHostname(hostname: string): boolean {
  return LOCAL_HOSTNAMES.has(hostname);
}

/** A PostgreSQL connection URL (DATABASE_ADMIN_URL). `env` is checked for libpq variables that could redirect it. */
export function assertLocalDatabaseUrl(
  raw: string | undefined,
  what = "the database URL",
  env: Record<string, string | undefined> = {},
): void {
  checkedDatabaseUrl(raw, what, env);
}

function checkedDatabaseUrl(raw: string | undefined, what: string, env: Record<string, string | undefined>): URL {
  const url = parse(what, raw);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") refuse(what, `the scheme ${url.protocol} is not accepted (only postgres or postgresql).`);
  assertLocalHost(what, url);
  for (const key of url.searchParams.keys()) {
    if (!HARMLESS_DATABASE_OPTIONS.has(key)) refuse(what, `the option "${key}" is not accepted: it could change where the connection goes.`);
  }
  for (const name of LIBPQ_REDIRECTS) {
    if (env[name]) refuse(what, `the environment variable ${name} is set and could redirect the connection. Unset it.`);
  }
  return url;
}

/** The parts of a validated local database URL, from which every URL a script uses is rebuilt (never cut out of the original string). */
export type LocalDatabaseParts = { scheme: string; userinfo: string; hostPort: string; database: string; query: string };

const DATABASE_NAME = /^[A-Za-z0-9_]+$/;

/**
 * Validates the URL AND takes it apart: the scripts that create and drop databases connect to several databases of the same
 * server, so they build each URL from these parts plus a database name checked with the same rule (`buildLocalDatabaseUrl`).
 * The URL must name a database; without one the derivation would be ambiguous, so it is refused with what to fix.
 */
export function parseLocalDatabaseUrl(
  raw: string | undefined,
  what = "the database URL",
  env: Record<string, string | undefined> = {},
): LocalDatabaseParts {
  const url = checkedDatabaseUrl(raw, what, env);
  const database = url.pathname.startsWith("/") ? url.pathname.slice(1) : url.pathname;
  if (database === "") {
    refuse(what, "it names no database. End it with the database name, for example postgres://postgres:postgres@localhost:5432/postgres");
  }
  if (!DATABASE_NAME.test(database)) {
    refuse(what, "the database name may only have letters, digits and underscores, with nothing after it (no extra path). Example: postgres://postgres:postgres@localhost:5432/postgres");
  }
  const parts: LocalDatabaseParts = {
    scheme: url.protocol.slice(0, -1),
    userinfo: url.username + (url.password ? `:${url.password}` : ""),
    hostPort: url.host,
    database,
    query: url.search.startsWith("?") ? url.search.slice(1) : "",
  };
  // Defense in depth: what is rebuilt must be the same local destination, for the database it came with and for any other name.
  for (const name of [database, "alojar_test"]) {
    const rebuilt = new URL(buildLocalDatabaseUrl(parts, name, what, env));
    if (rebuilt.hostname !== url.hostname || rebuilt.port !== url.port || rebuilt.username !== url.username || rebuilt.password !== url.password || rebuilt.protocol !== url.protocol) {
      refuse(what, "rebuilding the URL changed its destination.");
    }
  }
  return parts;
}

/** The URL for another database of the same local server. The result is validated again as a local URL. */
export function buildLocalDatabaseUrl(
  parts: LocalDatabaseParts,
  database: string,
  what = "the database URL",
  env: Record<string, string | undefined> = {},
): string {
  if (!DATABASE_NAME.test(database)) refuse(what, "the database name may only have letters, digits and underscores.");
  const built = `${parts.scheme}://${parts.userinfo ? `${parts.userinfo}@` : ""}${parts.hostPort}/${database}${parts.query ? `?${parts.query}` : ""}`;
  assertLocalDatabaseUrl(built, what, env);
  return built;
}
