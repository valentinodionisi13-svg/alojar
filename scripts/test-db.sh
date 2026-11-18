#!/usr/bin/env bash
# Database tests against a plain PostgreSQL (CI or local). Every scenario builds its own scratch database: it loads the
# Supabase stand-in AND Supabase's default privileges, applies the migrations and runs the tests.
#   DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres npm run test:db
# It DROPS and recreates databases, so it only accepts a local PostgreSQL (localhost, 127.0.0.1, ::1).
#
# Scenarios (what each one proves is printed as it runs):
#   1. complete      every migration of the repository (R-02 up to M2b) on a database with Supabase's default privileges:
#                    phase1..phase9, then the loader scripts. This is the state the repository leaves behind.
#   2. until_m3a     only the first four R-02 migrations (M1, M1b, M2, M3a): the state between the first batch and M3b/M2b
#                    (decision D17), which production goes through if they are applied one at a time: phase1..phase9.
#   3. control       the migrations BEFORE R-02, same defaults: phase8 MUST FAIL. If it passed, the privilege tests would no
#                    longer detect the problem that originated R-02, and the script fails.
#   4. nodefaults    every migration WITHOUT Supabase's defaults: what the design guarantees by itself (phase8, phase9).
#   5. reversals     every R-02 migration forwards, then every reversal of supabase/reversals backwards, comparing a complete
#                    catalog snapshot with the state before each step.
#   6. mutations     deliberately broken copies of the scenarios above: each one must make its test file fail, at the expected check.
set -euo pipefail
ADMIN_URL="${DATABASE_ADMIN_URL:-postgres://postgres:postgres@localhost:5432/postgres}"
# Refuse anything that is not local before a single statement runs, and rebuild every URL psql uses from the validated parts
# (shared logic: scripts/lib/local-only.ts, scripts/lib/local-db-url.sh). The URL must end with a database name.
. scripts/lib/local-db-url.sh
local_db_load "$ADMIN_URL"
TEST_DB="alojar_test"
ADMIN_URL="$(local_db_url "$DB_ADMIN")"
TEST_URL="$(local_db_url "$TEST_DB")"
url() { local_db_url "$1"; }
fail() { echo "FAILED: $*" >&2; exit 1; }

CONTROL_DB="alojar_test_control"
NODEF_DB="alojar_test_nodefaults"
M3A_DB="alojar_test_until_m3a"
REV_DB="alojar_test_reversals"
MUT_DB="alojar_test_mutation"

# The migrations of the R-02 remediation, in order: M1, M1b, M2, M3a, M3b, M2b. Everything else in supabase/migrations is "before R-02".
R02_FILES=(20261118000001_restore_table_privileges.sql 20261118000002_guard_guest_account_link.sql
           20261118000003_lock_default_privileges.sql 20261118000004_service_role_minimum_grants.sql
           20261118000005_service_role_revoke_excess.sql 20261118000006_service_role_closed_defaults.sql)
PRE_R02=()
for file in supabase/migrations/*.sql; do
  skip=0
  for name in "${R02_FILES[@]}"; do [ "$(basename "$file")" = "$name" ] && skip=1; done
  [ "$skip" = "1" ] || PRE_R02+=("$file")
done
for name in "${R02_FILES[@]}"; do [ -f "supabase/migrations/$name" ] || fail "supabase/migrations/$name is missing"; done
# Anything after the six R-02 files (a later migration) would also be in "complete"; until_m3a is "before R-02" plus the first four.
UNTIL_M3A=("${PRE_R02[@]}")
for i in 0 1 2 3; do UNTIL_M3A+=("supabase/migrations/${R02_FILES[$i]}"); done

# Supabase's default privileges (the origin of R-02). They are loaded BEFORE the migrations because a default privilege only
# affects objects created afterwards. Without them a database is stricter than a real Supabase project and the privilege checks
# (phase8, phase9) could pass while production is open, so the script refuses to continue if they are missing.
DEFAULTS_CHECK="select count(*) from (values ('r'), ('S'), ('f')) o(t), (values ('anon'), ('authenticated'), ('service_role')) g(role)
  where not exists (select 1 from pg_default_acl d, aclexplode(d.defaclacl) e
                     where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace
                       and d.defaclobjtype = o.t::\"char\" and e.grantee = g.role::regrole)"

# build_db <database> <1: with Supabase's default privileges | 0: without> <sql file>...
build_db() {
  local db="$1" defaults="$2"
  shift 2
  psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "drop database if exists ${db}" -c "create database ${db}"
  psql "$(url "$db")" -X -q -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql
  if [ "$defaults" = "1" ]; then
    psql "$(url "$db")" -X -q -v ON_ERROR_STOP=1 -f supabase/tests/00_supabase_default_privileges.sql
    local missing
    missing="$(psql "$(url "$db")" -X -q -At -v ON_ERROR_STOP=1 -c "$DEFAULTS_CHECK")"
    if [ "$missing" != "0" ]; then
      fail "the Supabase default privileges are not in the test database ($missing missing): the privilege tests would prove nothing."
    fi
  fi
  local file
  for file in "$@"; do
    psql "$(url "$db")" -X -q -v ON_ERROR_STOP=1 -f "$file"
  done
}

# run_phase <database> <scenario> <test file>: any failing check makes psql (and so this script) fail.
run_phase() {
  echo "== $3 [$2]"
  psql "$(url "$1")" -X -q -v ON_ERROR_STOP=1 -v scenario="$2" -f "$3" | tail -n 4
}

# ----------------------------------------------------------------------------------------------------------- 1. complete
echo "### 1. complete: every migration of the repository on a database with Supabase's default privileges"
build_db "$TEST_DB" 1 supabase/migrations/*.sql
for file in supabase/tests/phase*.sql; do
  run_phase "$TEST_DB" complete "$file"
done
# The four loader scripts (supabase/e2e and supabase/demo), run for real against copies of the test database.
echo "== supabase/tests/seed_guards.sh"
bash supabase/tests/seed_guards.sh "$ADMIN_URL" "$TEST_DB"

# ---------------------------------------------------------------------------------------------------------- 2. until_m3a
echo "### 2. until_m3a: only M1, M1b, M2 and M3a (the state before M3b and M2b)"
build_db "$M3A_DB" 1 "${UNTIL_M3A[@]}"
for file in supabase/tests/phase*.sql; do
  run_phase "$M3A_DB" until_m3a "$file"
done

# ------------------------------------------------------------------------------------------------------------- 3. control
echo "### 3. control: the migrations before R-02 must be REJECTED by the privilege tests"
build_db "$CONTROL_DB" 1 "${PRE_R02[@]}"
control_rc=0
control_out="$(psql "$(url "$CONTROL_DB")" -X -q -v ON_ERROR_STOP=1 -v scenario=until_m3a -f supabase/tests/phase8_privileges.sql 2>&1)" || control_rc=$?
[ "$control_rc" != "0" ] || fail "phase8 PASSED on the migrations before R-02: the privilege tests no longer detect the problem."
for marker in "P4: anon cannot read" "P6: authenticated cannot truncate" "P15: effective privileges"; do
  echo "$control_out" | grep -q "$marker" || fail "phase8 failed on the migrations before R-02, but not on '$marker': it must detect that."
done
echo "   ok: phase8 rejects the state before R-02 ($(echo "$control_out" | grep -oE '[0-9]+ passed, [0-9]+ FAILED' | head -1))"

# --------------------------------------------------------------------------------------------------------- 4. nodefaults
echo "### 4. nodefaults: without Supabase's default privileges the design must still hold (what the code needs, closed objects)"
build_db "$NODEF_DB" 0 supabase/migrations/*.sql
run_phase "$NODEF_DB" nodefaults supabase/tests/phase8_privileges.sql
run_phase "$NODEF_DB" nodefaults supabase/tests/phase9_service_role.sql

# ------------------------------------------------------------------------------------------------------------ 5. reversals
echo "### 5. reversals: every R-02 migration forwards, then every reversal backwards, against a complete catalog snapshot"
WORK="$(mktemp -d)"
build_db "$REV_DB" 1 "${PRE_R02[@]}"
snapshot() {
  psql "$(url "$REV_DB")" -X -q -At -v ON_ERROR_STOP=1 -f supabase/tests/lib/privilege_snapshot.sql | sort > "$1"
  # A snapshot that comes back empty would make every comparison pass: refuse it.
  [ "$(wc -l < "$1")" -gt 500 ] || fail "the catalog snapshot $1 is empty or incomplete"
}
apply_file() { psql "$(url "$REV_DB")" -X -q -v ON_ERROR_STOP=1 -f "$1" > /dev/null; }
same() { diff -q "$WORK/$2" "$WORK/$3" > /dev/null || { diff "$WORK/$2" "$WORK/$3" | head -8 >&2; fail "$1"; }; echo "   ok: $1"; }
changes() { ! diff -q "$WORK/$2" "$WORK/$3" > /dev/null || fail "$1"; echo "   ok: $1"; }

FORWARD=()
for name in "${R02_FILES[@]}"; do FORWARD+=("supabase/migrations/$name"); done
BACKWARD=(supabase/reversals/R_M2b.sql supabase/reversals/R_M3b.sql supabase/reversals/R_M3a.sql supabase/reversals/R_M2.sql
          supabase/reversals/R_M1b.sql supabase/reversals/R_M1.sql)
LABELS=(M1 M1b M2 M3a M3b M2b)
snapshot "$WORK/s0"
for i in 0 1 2 3 4 5; do
  [ -f "${BACKWARD[$((5 - i))]}" ] || fail "${BACKWARD[$((5 - i))]} is missing"
  apply_file "${FORWARD[$i]}"
  snapshot "$WORK/s$((i + 1))"
  changes "${LABELS[$i]} changes the state" "s$i" "s$((i + 1))"
done
for i in 0 1 2 3 4 5; do
  n=$((6 - i))
  apply_file "${BACKWARD[$i]}"
  snapshot "$WORK/back$n"
  same "the reversal of ${LABELS[$((n - 1))]} restores the state before it" "s$((n - 1))" "back$n"
done
for i in 0 1 2 3 4 5; do apply_file "${FORWARD[$i]}"; done
snapshot "$WORK/s6again"
same "forwards, backwards and forwards again equals the first pass" s6 s6again
for i in 0 1 2 3 4 5; do apply_file "${FORWARD[$i]}"; done
snapshot "$WORK/s6twice"
same "applying every migration a second time changes nothing (idempotent)" s6 s6twice
rm -rf "$WORK"

# ------------------------------------------------------------------------------------------------------------ 6. mutations
echo "### 6. mutations: a broken copy of a scenario must be REJECTED by its test file, at the expected check"
# mutate <label> <template database> <scenario> <test file> <expected failing check> <sql that breaks the copy>
mutate() {
  local label="$1" template="$2" scenario="$3" file="$4" marker="$5" sql="$6" rc=0 out
  psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "drop database if exists ${MUT_DB}" -c "create database ${MUT_DB} template ${template}"
  psql "$(url "$MUT_DB")" -X -q -v ON_ERROR_STOP=1 -c "$sql"
  out="$(psql "$(url "$MUT_DB")" -X -q -v ON_ERROR_STOP=1 -v scenario="$scenario" -f "$file" 2>&1)" || rc=$?
  [ "$rc" != "0" ] || fail "the mutation '$label' was NOT detected: $file passed."
  echo "$out" | grep -q "$marker" || fail "the mutation '$label' made $file fail, but not at '$marker'."
  echo "   ok: detected: $label"
}
P8=supabase/tests/phase8_privileges.sql
P9=supabase/tests/phase9_service_role.sql
mutate "authenticated regains TRUNCATE on rates" "$TEST_DB" complete "$P8" "P6: authenticated cannot truncate rates" \
  "grant truncate on public.rates to authenticated"
mutate "authenticated regains a table-wide UPDATE on guests" "$TEST_DB" complete "$P8" "P3a:" \
  "grant update on public.guests to authenticated"
mutate "the guest_account_id guard trigger is gone" "$TEST_DB" complete "$P8" "P8a:" \
  "drop trigger guests_guard_account_link on public.guests"
mutate "anon can execute a service-only function" "$TEST_DB" complete "$P8" "P14a:" \
  "grant execute on function public.checkout_prepare(uuid) to anon"
mutate "anon can read payments" "$TEST_DB" complete "$P8" "P4: anon cannot read payments" \
  "grant select on public.payments to anon"
mutate "new tables are open to anon again (default privileges)" "$TEST_DB" complete "$P8" "P11a:" \
  "alter default privileges for role postgres in schema public grant all on tables to anon"
mutate "new functions are executable by PUBLIC again (default privileges)" "$TEST_DB" complete "$P8" "P12a:" \
  "alter default privileges for role postgres grant execute on functions to public"
mutate "new sequences are open to authenticated again (default privileges)" "$TEST_DB" complete "$P8" "P11c:" \
  "alter default privileges for role postgres in schema public grant all on sequences to authenticated"
mutate "the Storage helper is no longer executable by authenticated" "$TEST_DB" complete "$P8" "P16:" \
  "revoke execute on function private.site_media_org(text) from public"
mutate "without Supabase's defaults, service_role loses a column the paid e-mail joins on" "$NODEF_DB" nodefaults "$P9" "S1 paid mail" \
  "revoke select (unit_type_id) on public.bookings from service_role"
mutate "service_role can read the refresh token again" "$TEST_DB" complete "$P9" "S2 payment_accounts: the refresh token column" \
  "grant select on public.payment_accounts to service_role"
mutate "service_role gains a function the code does not use" "$TEST_DB" complete "$P9" "S2 service_role executes exactly the eleven" \
  "grant execute on function public.my_permissions() to service_role"
mutate "service_role gains a private function" "$TEST_DB" complete "$P9" "S2 service_role executes no function of private" \
  "grant execute on function private.current_org_id() to service_role"
mutate "service_role loses one of the eleven functions" "$TEST_DB" complete "$P9" "S1 function: checkout_prepare" \
  "revoke execute on function public.checkout_prepare(uuid) from service_role"
mutate "new tables are open to service_role again (M2b undone)" "$TEST_DB" complete "$P8" "P11b:" \
  "alter default privileges for role postgres in schema public grant all on tables to service_role"
mutate "M3b is missing: service_role keeps a table the code never reads" "$M3A_DB" until_m3a "$P9" "K1" \
  "revoke all on public.organizations from service_role"

# The scratch databases of the scenarios are not needed any more.
psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "drop database if exists ${CONTROL_DB}" -c "drop database if exists ${NODEF_DB}" \
  -c "drop database if exists ${M3A_DB}" -c "drop database if exists ${REV_DB}" -c "drop database if exists ${MUT_DB}"
echo "Database tests passed."
