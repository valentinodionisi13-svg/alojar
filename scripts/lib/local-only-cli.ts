/**
 * Shell entry point of the local-only guard, so bash scripts share the TypeScript logic instead of copying it.
 *
 *   DATABASE_ADMIN_URL=... tsx scripts/lib/local-only-cli.ts database-parts DATABASE_ADMIN_URL
 *   NEXT_PUBLIC_SUPABASE_URL=... tsx scripts/lib/local-only-cli.ts supabase-url NEXT_PUBLIC_SUPABASE_URL
 *
 * The second argument is the NAME of the environment variable (the value never appears in the process list).
 * `database-parts` validates a PostgreSQL URL (local only, with a database name) and prints, one per line, the scheme, the
 * userinfo (may be empty), host:port, the database, the options (may be empty) and the word "ok". scripts/lib/local-db-url.sh
 * rebuilds every psql URL from those parts, so no URL is ever derived by cutting strings.
 * Exit 0: local. Exit 1: refused (reason on stderr, never the URL). Exit 2: wrong usage.
 */
import { assertLocalSupabaseUrl, LocalOnlyError, parseLocalDatabaseUrl } from "./local-only";

const [kind, variable] = process.argv.slice(2);
if (!variable || (kind !== "database-parts" && kind !== "supabase-url")) {
  console.error("Usage: local-only-cli.ts <database-parts|supabase-url> <ENV_VARIABLE_NAME>");
  process.exit(2);
}

try {
  const value = process.env[variable];
  if (kind === "database-parts") {
    const parts = parseLocalDatabaseUrl(value, variable, process.env);
    console.log([parts.scheme, parts.userinfo, parts.hostPort, parts.database, parts.query, "ok"].join("\n"));
  } else {
    assertLocalSupabaseUrl(value, variable);
  }
} catch (error) {
  if (!(error instanceof LocalOnlyError)) throw error;
  console.error(error.message);
  process.exit(1);
}
