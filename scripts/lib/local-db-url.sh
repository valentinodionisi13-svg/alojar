#!/usr/bin/env bash
# Shared by scripts/test-db.sh and supabase/tests/seed_guards.sh (source it from the repository root).
#
# Both scripts create and drop databases. They accept a PostgreSQL server only if it is LOCAL (localhost, 127.0.0.1, ::1),
# and every URL handed to psql is REBUILT from the parts of the validated URL plus a database name that has been checked,
# never cut out of the original string. The rules live in scripts/lib/local-only.ts; this file only reads its answer.
#
#   local_db_load <url>      validates <url> (it must name a database) and sets DB_SCHEME DB_USERINFO DB_HOSTPORT DB_ADMIN DB_QUERY.
#                            Returns 1 and prints why on stderr when the URL is refused. It prints the host, never the URL.
#   local_db_url <database>  prints the URL of <database> on that same server. An invalid name (or no prior local_db_load) returns 1
#                            and prints REFUSED_DB_URL: never empty, never the original value, and it cannot connect anywhere
#                            useful (a bare `psql ""` would fall back to PGHOST and the like).

# The URL printed instead of a real one when a request is refused. Loopback, port 1, and every place libpq could take the
# destination from is stated in the URL itself (host, port, hostaddr), so PGHOST, PGPORT, PGHOSTADDR and PGSERVICE cannot
# redirect it: it can only ever try 127.0.0.1:1, where nothing listens.
REFUSED_DB_URL="postgres://127.0.0.1:1/refused?hostaddr=127.0.0.1"

local_db_load() {
  local parts
  parts="$(DATABASE_ADMIN_URL="${1:-}" npx --no-install tsx scripts/lib/local-only-cli.ts database-parts DATABASE_ADMIN_URL)" || return 1
  DB_SCHEME="" DB_USERINFO="" DB_HOSTPORT="" DB_ADMIN="" DB_QUERY=""
  local end=""
  { IFS= read -r DB_SCHEME; IFS= read -r DB_USERINFO; IFS= read -r DB_HOSTPORT; IFS= read -r DB_ADMIN; IFS= read -r DB_QUERY; IFS= read -r end; } <<<"$parts"
  if [ "$end" != "ok" ] || [ -z "$DB_SCHEME" ] || [ -z "$DB_HOSTPORT" ] || [ -z "$DB_ADMIN" ]; then
    echo "Local-only guard refused the database URL: the checker gave an unexpected answer." >&2
    return 1
  fi
}

local_db_url() {
  case "${1:-}" in
    "" | *[!A-Za-z0-9_]*)
      echo "Local-only guard refused: invalid database name." >&2
      echo "$REFUSED_DB_URL"
      return 1
      ;;
  esac
  if [ -z "${DB_HOSTPORT:-}" ]; then
    echo "Local-only guard refused: local_db_load was not run." >&2
    echo "$REFUSED_DB_URL"
    return 1
  fi
  if [ -n "$DB_USERINFO" ]; then
    echo "${DB_SCHEME}://${DB_USERINFO}@${DB_HOSTPORT}/${1}${DB_QUERY:+?$DB_QUERY}"
  else
    echo "${DB_SCHEME}://${DB_HOSTPORT}/${1}${DB_QUERY:+?$DB_QUERY}"
  fi
}
