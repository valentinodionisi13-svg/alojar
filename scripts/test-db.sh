#!/usr/bin/env bash
# Database tests against a plain PostgreSQL (CI or local). Recreates a scratch
# database, loads the Supabase stand-in, applies every migration, runs the tests.
#   DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:db
set -euo pipefail
ADMIN_URL="${DATABASE_ADMIN_URL:-postgres://postgres:postgres@localhost:5432/postgres}"
TEST_DB="alojar_test"
TEST_URL="${ADMIN_URL%/*}/${TEST_DB}"

psql "$ADMIN_URL" -q -v ON_ERROR_STOP=1 -c "drop database if exists ${TEST_DB}" -c "create database ${TEST_DB}"
psql "$TEST_URL" -q -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql
for file in supabase/migrations/*.sql; do
  psql "$TEST_URL" -q -v ON_ERROR_STOP=1 -f "$file"
done
for file in supabase/tests/phase*.sql; do
  echo "== $file"
  psql "$TEST_URL" -q -v ON_ERROR_STOP=1 -f "$file" | tail -n 4
done
# The four loader scripts (supabase/e2e and supabase/demo), run for real against copies of the test database.
echo "== supabase/tests/seed_guards.sh"
bash supabase/tests/seed_guards.sh "$ADMIN_URL" "$TEST_DB"
echo "Database tests passed."
