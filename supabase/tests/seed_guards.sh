#!/usr/bin/env bash
# Behavioural tests for the four loader scripts (supabase/e2e and supabase/demo: seed.sql and teardown.sql).
#
# They run each script with psql against a DISPOSABLE PostgreSQL, with ON_ERROR_STOP OFF (psql's default: after an
# error it carries on with the next statement), and compare the real contents of the database before and after.
# Checking psql's exit code or the text of the script is not enough: what matters is that nothing was written.
#
#   bash supabase/tests/seed_guards.sh <admin-url> [template-database]
#   e.g. bash supabase/tests/seed_guards.sh postgres://postgres:postgres@localhost:5432/postgres alojar_test
#
# <template-database> is a database that already has the stub of 00_local_supabase_stub.sql and every migration
# (scripts/test-db.sh builds it as alojar_test). It is only COPIED (create database ... template ...), never modified.
# Every scenario runs in its own copy, and all the copies are dropped at the end. Never point this at a real project:
# it creates and drops databases.
#
# The suite does not trust itself: a snapshot that fails, comes back empty or has the wrong number of tables is a
# FAILURE, a data preparation that fails or does not leave the rows it was meant to is a FAILURE, and section 1
# feeds the harness deliberately broken inputs to prove that each of those failures is reported.
#
# SEED_GUARDS_SQL_ROOT (default: supabase) is the folder that holds e2e/ and demo/. It exists so the suite can be run
# against an older copy of the scripts to prove that it detects the defects it was written for.
set -uo pipefail

ADMIN_URL="${1:?usage: seed_guards.sh <admin-url> [template-database]}"
# It creates and drops databases: local PostgreSQL only. Every URL psql gets is rebuilt from the validated parts of this one
# plus a checked database name (shared logic: scripts/lib/local-only.ts, scripts/lib/local-db-url.sh). The URL must name a database.
. scripts/lib/local-db-url.sh
local_db_load "$ADMIN_URL" || exit 1
ADMIN_URL="$(local_db_url "$DB_ADMIN")" || exit 1
TEMPLATE="${2:-alojar_test}"
SQL_ROOT="${SEED_GUARDS_SQL_ROOT:-supabase}"
PREFIX="sg$$"
WORK="$(mktemp -d)"
FAILED=0
PASSED=0
CREATED=()
READER_ROLE="${PREFIX}_reader"
EXPECTED_TABLES=0

url() { local_db_url "$1"; }
cleanup() {
  for db in "${CREATED[@]:-}"; do [ -n "$db" ] && psql "$ADMIN_URL" -X -q -c "drop database if exists \"$db\" with (force)" >/dev/null 2>&1; done
  psql "$ADMIN_URL" -X -q -c "drop role if exists \"$READER_ROLE\"" >/dev/null 2>&1
  rm -rf "$WORK"
}
trap cleanup EXIT

pass() { PASSED=$((PASSED + 1)); echo "  ok   $1"; }
fail() { FAILED=$((FAILED + 1)); echo "  FAIL $1"; }
check() { if [ "$1" = "$2" ]; then pass "$3"; else fail "$3 (expected '$2', got '$1')"; fi; }

# The loaders need a few things the minimal stub does not have: pgcrypto, auth.identities and the Auth columns they fill in.
PRELUDE="
create extension if not exists pgcrypto;
alter table auth.users
  add column if not exists instance_id uuid, add column if not exists aud text, add column if not exists role text,
  add column if not exists encrypted_password text, add column if not exists raw_app_meta_data jsonb,
  add column if not exists created_at timestamptz, add column if not exists updated_at timestamptz,
  add column if not exists confirmation_token text, add column if not exists recovery_token text,
  add column if not exists email_change_token_new text, add column if not exists email_change text;
create table if not exists auth.identities (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade,
  provider_id text not null, provider text not null, identity_data jsonb not null default '{}'::jsonb,
  last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz
);
"

DB=""
new_db() { # new_db <name> <template>: creates the copy and leaves its name in $DB (no subshell, so a failure can stop the run)
  local name="${PREFIX}_$1"
  psql "$ADMIN_URL" -X -q -v ON_ERROR_STOP=1 -c "create database \"$name\" template \"$2\"" >/dev/null || { echo "cannot create $name"; exit 2; }
  CREATED+=("$name")
  DB="$name"
}
sql() { psql "$(url "$1")" -X -q -At -v ON_ERROR_STOP=1 -c "$2"; }

# --- data preparation: it must succeed, and it must leave what it was meant to leave -----------------------------------
# apply_sql <label> <db> <sql>: runs it with ON_ERROR_STOP on; a failure is reported and returns 1.
apply_sql() {
  local out
  if ! out="$(psql "$(url "$2")" -X -q -At -v ON_ERROR_STOP=1 -c "$3" 2>&1)"; then
    fail "$1: the data preparation FAILED: $(echo "$out" | head -n 1)"; return 1
  fi
}
# apply_file <label> <db> <file>
apply_file() {
  local out
  if ! out="$(psql "$(url "$2")" -X -q -At -v ON_ERROR_STOP=1 -f "$3" 2>&1)"; then
    fail "$1: the data preparation FAILED: $(echo "$out" | grep -m1 -E 'ERROR|No such file' )"; return 1
  fi
}
# expect_value <label> <db> <sql> <expected>: a precondition or a result, read from the real database.
expect_value() {
  local got
  if ! got="$(sql "$2" "$3" 2>&1)"; then fail "$1: the check query FAILED: $(echo "$got" | head -n 1)"; return 1; fi
  if [ "$got" = "$4" ]; then pass "$1"; else fail "$1 (expected '$4', got '$got')"; return 1; fi
}

# --- snapshots ------------------------------------------------------------------------------------------------------
# One line per table of public and auth: its name and a hash of all its rows. Equal snapshots mean the same data.
SNAPSHOT_SQL="
select schemaname || '.' || tablename || ' ' ||
       md5(query_to_xml(format('select coalesce(string_agg(md5(x::text), '','' order by md5(x::text)), '''') from %I.%I as x', schemaname, tablename), false, true, '')::text)
  from pg_tables where schemaname in ('public', 'auth') order by 1;
"
# snapshot <db> <file> [connection-url]: returns 0 only when the query ran, produced one well-formed line per table, and
# the number of lines is the number of tables the template has. Anything else prints the reason and returns 1.
snapshot() {
  local target="${3:-$(url "$1")}" status lines
  psql "$target" -X -q -At -v ON_ERROR_STOP=1 -c "$SNAPSHOT_SQL" >"$2" 2>"$2.err"
  status=$?
  if [ "$status" -ne 0 ]; then echo "the snapshot query failed (psql exit $status): $(head -n 1 "$2.err" | cut -c1-160)"; return 1; fi
  lines="$(wc -l <"$2" | tr -d ' ')"
  if [ "$lines" -eq 0 ]; then echo "the snapshot is EMPTY"; return 1; fi
  if [ "$lines" -ne "$EXPECTED_TABLES" ]; then echo "the snapshot has $lines tables, the template has $EXPECTED_TABLES"; return 1; fi
  if grep -qvE '^[a-z_0-9]+\.[a-z_0-9]+ [0-9a-f]{32}$' "$2"; then echo "the snapshot has malformed lines"; return 1; fi
  for table in public.organizations public.bookings public.guests public.payments auth.users; do
    grep -q "^$table " "$2" || { echo "the snapshot lacks $table"; return 1; }
  done
}

# run_loader <db> <file> [psql options...]: ON_ERROR_STOP stays off on purpose. Output goes to $WORK/out.
run_loader() {
  local db="$1" file="$2"; shift 2
  psql "$(url "$db")" -X -v ON_ERROR_STOP=0 "$@" -f "$file" >"$WORK/out" 2>&1
}

# rejected <label> <db> <file> [psql options]: the loader must refuse and leave every table exactly as it was.
rejected() {
  local label="$1" db="$2" file="$3" why; shift 3
  if ! why="$(snapshot "$db" "$WORK/before")"; then fail "$label: cannot take the snapshot before: $why"; return 1; fi
  run_loader "$db" "$file" "$@"
  if ! why="$(snapshot "$db" "$WORK/after")"; then fail "$label: cannot take the snapshot after: $why"; return 1; fi
  if grep -q "refusing to run" "$WORK/out"; then pass "$label: the guard refused"; else fail "$label: the guard did not refuse"; fi
  if diff -q "$WORK/before" "$WORK/after" >/dev/null; then
    pass "$label: every table is exactly as before"
  else
    fail "$label: the database CHANGED after the guard refused; tables that differ:"
    diff "$WORK/before" "$WORK/after" | grep '^[<>]' | awk '{print "         " $2}' | sort -u
  fi
}

# failed_midway <label> <db> <file> [psql options]: a statement fails after the guard passed; nothing may remain.
# The failure is an injected 'injected failure' trigger error, and the test requires to SEE it.
failed_midway() {
  local label="$1" db="$2" file="$3" why; shift 3
  if ! why="$(snapshot "$db" "$WORK/before")"; then fail "$label: cannot take the snapshot before: $why"; return 1; fi
  run_loader "$db" "$file" "$@"
  if ! why="$(snapshot "$db" "$WORK/after")"; then fail "$label: cannot take the snapshot after: $why"; return 1; fi
  if grep -q "injected failure" "$WORK/out"; then pass "$label: the injected failure happened"; else fail "$label: the injected failure never happened (the test is not exercising what it claims)"; fi
  if diff -q "$WORK/before" "$WORK/after" >/dev/null; then
    pass "$label: nothing was left behind"
  else
    fail "$label: partial changes remain; tables that differ:"
    diff "$WORK/before" "$WORK/after" | grep '^[<>]' | awk '{print "         " $2}' | sort -u
  fi
}

# expect_detected <label> <command...>: the command is a harness helper fed with a deliberately broken input. It runs in a
# subshell (so its own counters are discarded) and the harness only passes if the helper reported a FAIL.
expect_detected() {
  local label="$1"; shift
  ( "$@" ) >"$WORK/meta" 2>&1
  if grep -q '^  FAIL' "$WORK/meta"; then pass "harness: $label"; else fail "harness: $label was NOT detected (the suite could report a false pass)"; fi
}

# A trigger that raises when the loader writes to <table> (mid-script) or when the transaction is about to commit.
INJECT_FN="create function public.sg_fail() returns trigger language plpgsql as \$\$ begin raise exception 'injected failure'; end \$\$;"
inject_now() { apply_sql "inject" "$1" "$INJECT_FN create trigger sg_fail before $3 on $2 for each row execute function public.sg_fail();"; }
inject_at_commit() { apply_sql "inject" "$1" "$INJECT_FN create constraint trigger sg_fail after $3 on $2 deferrable initially deferred for each row execute function public.sg_fail();"; }

E2E_SEED="$SQL_ROOT/e2e/seed.sql"; E2E_DOWN="$SQL_ROOT/e2e/teardown.sql"
DEMO_SEED="$SQL_ROOT/demo/seed.sql"; DEMO_DOWN="$SQL_ROOT/demo/teardown.sql"

echo "== preparing disposable databases (copies of $TEMPLATE)"
new_db tpl "$TEMPLATE"; TPL="$DB"
psql "$(url "$TPL")" -X -q -v ON_ERROR_STOP=1 -c "$PRELUDE" >/dev/null || { echo "cannot prepare the template"; exit 2; }
EXPECTED_TABLES="$(sql "$TPL" "select count(*) from pg_tables where schemaname in ('public', 'auth')")"
[ "${EXPECTED_TABLES:-0}" -gt 20 ] || { echo "the template has only ${EXPECTED_TABLES:-0} tables: it is not a migrated database"; exit 2; }
psql "$ADMIN_URL" -X -q -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$TPL'" >/dev/null 2>&1

# Test data, real data and the fixtures. Real data uses addresses that are not reserved test addresses.
REAL_USER="insert into auth.users (id, email) values ('99999999-0000-4000-8000-000000000001', 'owner@real.example');"
REAL_ORG="insert into public.organizations (name, slug) values ('Real Hotel', 'real-hotel');"
real_org_with_member() { # real_org_with_member <slug>: a real organization with a real member (and its owner role)
  echo "$REAL_USER
  insert into public.organizations (name, slug) values ('Real $1', '$1');
  select private.seed_system_roles((select id from public.organizations where slug = '$1'));
  insert into public.memberships (organization_id, user_id, role_id, all_properties)
  values ((select id from public.organizations where slug = '$1'), '99999999-0000-4000-8000-000000000001',
          (select r.id from public.roles r join public.organizations o on o.id = r.organization_id where o.slug = '$1' and r.is_system and r.key = 'owner'), true);"
}
REAL_OWNER="$REAL_USER insert into public.platform_owner (user_id) values ('99999999-0000-4000-8000-000000000001');"
BYSTANDER="insert into auth.users (id, email) values ('99999999-0000-4000-8000-000000000002', 'bystander@real.example');"

# --- a database that already holds E2E data and one with the demo data, built with the loaders themselves
new_db e2e_base "$TPL"; E2E_BASE="$DB"
apply_file "e2e base" "$E2E_BASE" "$E2E_SEED" || { echo "the e2e seed failed on a clean database"; exit 2; }
expect_value "e2e base: the seed left 4 users, 2 organizations and the platform owner" "$E2E_BASE" \
  "select (select count(*) from auth.users where email like '%@e2e.invalid') || '/' || (select count(*) from public.organizations where slug like 'e2e-%') || '/' || (select count(*) from public.platform_owner)" "4/2/1" || exit 2
new_db demo_base "$TPL"; DEMO_BASE="$DB"
apply_file "demo base" "$DEMO_BASE" "$DEMO_SEED" || { echo "the demo seed failed on a clean database"; exit 2; }
expect_value "demo base: the seed left the demo organization and user" "$DEMO_BASE" \
  "select (select count(*) from public.organizations where slug = 'demo-cabanas') || '/' || (select count(*) from auth.users where email = 'demo@demo.invalid')" "1/1" || exit 2
psql "$ADMIN_URL" -X -q -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('$E2E_BASE', '$DEMO_BASE')" >/dev/null 2>&1

# ======================================================================================================================
echo "== 1. the harness itself: broken inputs must be reported, never pass"
check "$(snapshot "$TPL" "$WORK/s_ok" >/dev/null; echo $?)" 0 "harness: a good snapshot is accepted"
if why="$(snapshot "${PREFIX}_does_not_exist" "$WORK/s1")"; then fail "harness: a snapshot of a database that does not exist was ACCEPTED"; else pass "harness: a snapshot that cannot connect is rejected ($why)"; fi
psql "$ADMIN_URL" -X -q -c "create database \"${PREFIX}_empty\" template template0" >/dev/null 2>&1 && CREATED+=("${PREFIX}_empty")
if why="$(snapshot "${PREFIX}_empty" "$WORK/s2")"; then fail "harness: an EMPTY snapshot was ACCEPTED"; else pass "harness: an empty snapshot is rejected ($why)"; fi
if psql "$ADMIN_URL" -X -q -c "create role \"$READER_ROLE\" login password 'reader' nosuperuser" >/dev/null 2>&1; then
  if why="$(snapshot "$TPL" "$WORK/s3" "${DB_SCHEME}://${READER_ROLE}:reader@${DB_HOSTPORT}/${TPL}")"; then fail "harness: a snapshot without privileges was ACCEPTED"; else pass "harness: a snapshot that hits 'permission denied' is rejected ($why)"; fi
else
  fail "harness: could not create the unprivileged role for the permission test"
fi
expect_detected "a failing snapshot makes 'rejected' fail" rejected "broken snapshot" "${PREFIX}_does_not_exist" "$E2E_SEED"
expect_detected "a failing snapshot makes 'failed_midway' fail" failed_midway "broken snapshot" "${PREFIX}_empty" "$E2E_SEED"
new_db h1 "$TPL"; hdb="$DB"
printf 'select 1 from there_is_no_such_table;\n' >"$WORK/broken.sql"
expect_detected "a data preparation file that fails" apply_file "broken preparation" "$hdb" "$WORK/broken.sql"
expect_detected "a data preparation statement that fails" apply_sql "broken preparation" "$hdb" "insert into public.no_such_table values (1)"
expect_detected "a preparation that succeeds but leaves nothing" expect_value "empty preparation" "$hdb" "select count(*) from public.organizations where slug like 'e2e-%'" 2
# A loader written the OLD way: the guard raises, and the statements after it run in autocommit.
cat >"$WORK/old_style.sql" <<'SQL'
do $$ begin if exists (select 1 from public.organizations where slug = 'real-hotel') then raise exception 'refusing to run: fake guard'; end if; end $$;
insert into public.organizations (name, slug) values ('Written after the guard', 'e2e-written-after-guard');
SQL
new_db h2 "$TPL"; hdb="$DB"; apply_sql "fixture" "$hdb" "$REAL_ORG"
expect_detected "a loader whose statements keep running after its guard refused" rejected "old-style loader" "$hdb" "$WORK/old_style.sql"
cat >"$WORK/no_guard.sql" <<'SQL'
begin;
insert into public.organizations (name, slug) values ('No guard at all', 'e2e-no-guard');
commit;
SQL
new_db h3 "$TPL"; hdb="$DB"; apply_sql "fixture" "$hdb" "$REAL_ORG"
expect_detected "a loader without any guard" rejected "unguarded loader" "$hdb" "$WORK/no_guard.sql"
cat >"$WORK/partial.sql" <<'SQL'
insert into public.organizations (name, slug) values ('Left behind', 'e2e-left-behind');
do $$ begin raise exception 'injected failure'; end $$;
SQL
new_db h4 "$TPL"; hdb="$DB"
expect_detected "a loader that fails after a committed change" failed_midway "partial loader" "$hdb" "$WORK/partial.sql"
cat >"$WORK/silent.sql" <<'SQL'
select 1;
SQL
new_db h5 "$TPL"; hdb="$DB"
expect_detected "a failure that never happens" failed_midway "silent loader" "$hdb" "$WORK/silent.sql"

# ======================================================================================================================
echo "== 2. every loader must refuse on a database with real data (psql keeps going after errors)"
echo "-- e2e/seed.sql"
new_db a1 "$TPL"; db="$DB"; apply_sql "a1" "$db" "$REAL_ORG" && rejected "real organization" "$db" "$E2E_SEED"
new_db a2 "$TPL"; db="$DB"; apply_sql "a2" "$db" "$REAL_OWNER" && rejected "real platform owner" "$db" "$E2E_SEED"
new_db a3 "$E2E_BASE"; db="$DB"; apply_sql "a3" "$db" "$REAL_ORG" && rejected "real organization next to leftover e2e data" "$db" "$E2E_SEED"
new_db a4 "$TPL"; db="$DB"; apply_sql "a4" "$db" "$REAL_ORG" && rejected "real organization, psql --single-transaction" "$db" "$E2E_SEED" --single-transaction
echo "-- e2e/teardown.sql"
new_db b1 "$E2E_BASE"; db="$DB"; apply_sql "b1" "$db" "$REAL_ORG" && rejected "real organization next to e2e data" "$db" "$E2E_DOWN"
new_db b2 "$TPL"; db="$DB"; apply_sql "b2" "$db" "$REAL_OWNER" && rejected "real platform owner" "$db" "$E2E_DOWN"
new_db b3 "$E2E_BASE"; db="$DB"; apply_sql "b3" "$db" "$REAL_ORG" && rejected "real organization, psql --single-transaction" "$db" "$E2E_DOWN" --single-transaction
echo "-- demo/seed.sql"
new_db c1 "$TPL"; db="$DB"; apply_sql "c1" "$db" "$REAL_ORG" && rejected "real organization" "$db" "$DEMO_SEED"
new_db c2 "$E2E_BASE"; db="$DB"; apply_sql "c2" "$db" "$REAL_ORG" && rejected "real organization next to e2e data" "$db" "$DEMO_SEED"
new_db c3 "$TPL"; db="$DB"; apply_sql "c3" "$db" "$REAL_ORG" && rejected "real organization, psql --single-transaction" "$db" "$DEMO_SEED" --single-transaction
echo "-- demo/teardown.sql"
new_db d1 "$DEMO_BASE"; db="$DB"; apply_sql "d1" "$db" "$REAL_ORG" \
  && expect_value "d1: the demo data to protect is there" "$db" "select count(*) from public.organizations where slug = 'demo-cabanas'" 1 \
  && rejected "real organization next to demo data" "$db" "$DEMO_DOWN"
new_db d2 "$DEMO_BASE"; db="$DB"; apply_sql "d2" "$db" "$REAL_ORG" \
  && expect_value "d2: the demo data to protect is there" "$db" "select count(*) from auth.users where email = 'demo@demo.invalid'" 1 \
  && rejected "real organization, psql --single-transaction" "$db" "$DEMO_DOWN" --single-transaction

# ======================================================================================================================
echo "== 3. a REAL organization is never touched, whatever its slug (identity is not a name)"
for slug in demo-cabanas e2e-cabanas; do
  # Each of these has a slug with a test prefix. None of them is test data, so every loader must refuse and change nothing.
  new_db "i1_${slug//-/_}" "$TPL"; db="$DB"; apply_sql "real $slug with real members" "$db" "$(real_org_with_member "$slug")" \
    && expect_value "real $slug: it exists with its real member" "$db" "select count(*) from public.memberships m join public.organizations o on o.id = m.organization_id where o.slug = '$slug'" 1 \
    && for loader in "$E2E_SEED" "$E2E_DOWN" "$DEMO_SEED" "$DEMO_DOWN"; do rejected "real $slug with real members vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done
done
new_db i2 "$TPL"; db="$DB"; apply_sql "i2" "$db" "insert into public.organizations (name, slug) values ('Real', 'e2e-cabanas');" \
  && for loader in "$E2E_SEED" "$E2E_DOWN" "$DEMO_DOWN"; do rejected "e2e-cabanas with no members and no invitations vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done
new_db i3 "$E2E_BASE"; db="$DB"; apply_sql "i3" "$db" "$(real_org_with_member e2e-cabanas)" \
  && expect_value "i3: the test data and the real organization coexist before the run" "$db" "select count(*) from public.organizations" 3 \
  && for loader in "$E2E_SEED" "$E2E_DOWN"; do rejected "e2e-cabanas next to the e2e data vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done
new_db i4 "$DEMO_BASE"; db="$DB"; apply_sql "i4" "$db" "$(real_org_with_member e2e-cabanas)" \
  && for loader in "$DEMO_SEED" "$DEMO_DOWN"; do rejected "e2e-cabanas next to the demo data vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done
new_db i5 "$TPL"; db="$DB"; apply_sql "i5" "$db" "insert into public.organizations (name, slug) values ('Real', 'demo-cabanas');
  select private.seed_system_roles((select id from public.organizations where slug = 'demo-cabanas'));
  insert into public.invitations (organization_id, email, role_id, token_hash, expires_at)
  values ((select id from public.organizations where slug = 'demo-cabanas'), 'dueño@real.example',
          (select r.id from public.roles r join public.organizations o on o.id = r.organization_id where o.slug = 'demo-cabanas' and r.is_system and r.key = 'owner'), 'tok1', now() + interval '1 day');" \
  && for loader in "$DEMO_SEED" "$DEMO_DOWN"; do rejected "demo-cabanas invited to a real address vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done
# One real member among test members is enough to refuse.
new_db i6 "$E2E_BASE"; db="$DB"
apply_sql "i6" "$db" "$REAL_USER
  insert into public.memberships (organization_id, user_id, role_id, all_properties)
  select o.id, '99999999-0000-4000-8000-000000000001', r.id, false from public.organizations o
    join public.roles r on r.organization_id = o.id and r.is_system and r.key = 'owner' where o.slug = 'e2e-org-a';" \
  && expect_value "i6: the test organization now has a real member" "$db" "select count(*) from public.memberships where user_id = '99999999-0000-4000-8000-000000000001'" 1 \
  && for loader in "$E2E_SEED" "$E2E_DOWN"; do rejected "a test organization with one REAL member vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done
# A marker a person can write themselves (user_metadata) is not the marker: the server-only app_metadata is.
FORGED="insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values ('99999999-0000-4000-8000-000000000003', 'forged@e2e.invalid', '{\"test_data\":\"e2e\"}', '{}');"
new_db i7 "$TPL"; db="$DB"; apply_sql "i7" "$db" "$FORGED" \
  && for loader in "$E2E_SEED" "$E2E_DOWN" "$DEMO_SEED" "$DEMO_DOWN"; do rejected "a reserved address with a self-written marker vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done
new_db i8 "$TPL"; db="$DB"; apply_sql "i8" "$db" "$FORGED
  insert into public.organizations (name, slug) values ('Forged', 'e2e-forged');
  select private.seed_system_roles((select id from public.organizations where slug = 'e2e-forged'));
  insert into public.memberships (organization_id, user_id, role_id, all_properties)
  values ((select id from public.organizations where slug = 'e2e-forged'), '99999999-0000-4000-8000-000000000003',
          (select r.id from public.roles r join public.organizations o on o.id = r.organization_id where o.slug = 'e2e-forged' and r.is_system and r.key = 'owner'), true);" \
  && for loader in "$E2E_SEED" "$E2E_DOWN"; do rejected "an organization owned by that forged user vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done
# A demo organization owned by an e2e user is not demo data either (the scope must match).
new_db i9 "$E2E_BASE"; db="$DB"
apply_sql "i9" "$db" "update public.organizations set slug = 'demo-mislabeled' where slug = 'e2e-org-b';" \
  && for loader in "$DEMO_SEED" "$DEMO_DOWN" "$E2E_DOWN"; do rejected "a demo-prefixed organization owned by an e2e user vs ${loader#"$SQL_ROOT"/}" "$db" "$loader"; done

# ======================================================================================================================
echo "== 4. a statement fails after the guard passed: no partial changes"
new_db e1 "$TPL"; db="$DB"; inject_now "$db" public.memberships insert && failed_midway "e2e seed, failure while writing" "$db" "$E2E_SEED"
new_db e2 "$TPL"; db="$DB"; inject_at_commit "$db" auth.users insert && failed_midway "e2e seed, failure when the transaction commits" "$db" "$E2E_SEED"
new_db e3 "$E2E_BASE"; db="$DB"; inject_now "$db" public.organizations delete && failed_midway "e2e teardown, failure while deleting" "$db" "$E2E_DOWN"
new_db e4 "$E2E_BASE"; db="$DB"; inject_at_commit "$db" public.organizations delete && failed_midway "e2e teardown, failure when the transaction commits" "$db" "$E2E_DOWN"
new_db e5 "$TPL"; db="$DB"; inject_now "$db" public.rates insert && failed_midway "demo seed, failure while writing" "$db" "$DEMO_SEED"
new_db e6 "$TPL"; db="$DB"; inject_at_commit "$db" auth.users insert && failed_midway "demo seed, failure when the transaction commits" "$db" "$DEMO_SEED"
new_db e7 "$DEMO_BASE"; db="$DB"; inject_now "$db" public.organizations delete && failed_midway "demo teardown, failure while deleting" "$db" "$DEMO_DOWN"
new_db e8 "$DEMO_BASE"; db="$DB"; inject_at_commit "$db" public.organizations delete && failed_midway "demo teardown, failure when the transaction commits" "$db" "$DEMO_DOWN"

# ======================================================================================================================
echo "== 5. legitimate runs"
E2E_USERS="select count(*) from auth.users where email like '%@e2e.invalid'"
E2E_ORGS="select count(*) from public.organizations where slug like 'e2e-%'"
user_hash() { sql "$1" "select coalesce(md5(string_agg(x::text, ',' order by x::text)), 'none') from (select * from auth.users where email = 'bystander@real.example') x"; }

new_db f1 "$TPL"; db="$DB"
apply_sql "f1" "$db" "$BYSTANDER" && expect_value "f1: the unrelated user is there" "$db" "select count(*) from auth.users where email = 'bystander@real.example'" 1 && {
  bystander_before="$(user_hash "$db")"
  run_loader "$db" "$E2E_SEED"
  check "$(sql "$db" "$E2E_USERS")" 4 "e2e seed on a clean database creates 4 users"
  check "$(sql "$db" "$E2E_ORGS")" 2 "e2e seed creates 2 organizations"
  check "$(sql "$db" "select count(*) from public.platform_owner")" 1 "e2e seed registers the platform owner"
  check "$(sql "$db" "select count(*) from auth.users where raw_app_meta_data ->> 'test_data' = 'e2e' and email like '%@e2e.invalid'")" 4 "e2e seed marks its 4 users as test users (app_metadata)"
  run_loader "$db" "$E2E_SEED"
  check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "$E2E_ORGS")" "4/2" "e2e seed is safe to run twice"
  check "$(user_hash "$db")" "$bystander_before" "e2e seed leaves an unrelated user untouched"
  snapshot "$db" "$WORK/plans_all" >/dev/null && grep -E '^public\.(plans|plan_features) ' "$WORK/plans_all" >"$WORK/plans_before"
  run_loader "$db" "$E2E_DOWN"
  check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "$E2E_ORGS")/$(sql "$db" "select count(*) from public.platform_owner")" "0/0/0" "e2e teardown removes the e2e users, organizations and platform owner"
  check "$(user_hash "$db")" "$bystander_before" "e2e teardown leaves the unrelated user exactly as it was"
  snapshot "$db" "$WORK/plans_all" >/dev/null && grep -E '^public\.(plans|plan_features) ' "$WORK/plans_all" >"$WORK/plans_after"
  check "$(cat "$WORK/plans_after")" "$(cat "$WORK/plans_before")" "e2e teardown does not touch the plans"
  run_loader "$db" "$E2E_DOWN"
  check "$(sql "$db" "$E2E_USERS")" 0 "e2e teardown is safe to run on an already clean database"
}
new_db f2 "$TPL"; db="$DB"
run_loader "$db" "$E2E_SEED" --single-transaction
check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "$E2E_ORGS")" "4/2" "e2e seed also works with psql --single-transaction"

new_db g1 "$E2E_BASE"; db="$DB"
DEMO_ORG="select count(*) from public.organizations where slug = 'demo-cabanas'"
DEMO_USER="select count(*) from auth.users where email = 'demo@demo.invalid'"
org_hash() { sql "$1" "select coalesce(md5(string_agg(x::text, ',' order by x::text)), 'none') from (select * from public.organizations where slug like '$2-%') x"; }
run_loader "$db" "$DEMO_SEED"
check "$(sql "$db" "$DEMO_ORG")/$(sql "$db" "$DEMO_USER")" "1/1" "demo seed works next to e2e data (the two are allowed to coexist)"
check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "$E2E_ORGS")" "4/2" "demo seed leaves the e2e data alone"
run_loader "$db" "$DEMO_SEED"
check "$(sql "$db" "$DEMO_ORG")/$(sql "$db" "$DEMO_USER")" "1/1" "demo seed is safe to run twice"
e2e_before="$(org_hash "$db" e2e)"
run_loader "$db" "$DEMO_DOWN"
check "$(sql "$db" "$DEMO_ORG")/$(sql "$db" "$DEMO_USER")" "0/0" "demo teardown removes the demo organization and user"
check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "$E2E_ORGS")/$(sql "$db" "select count(*) from public.platform_owner")" "4/2/1" "demo teardown leaves the e2e data alone"
check "$(org_hash "$db" e2e)" "$e2e_before" "demo teardown leaves the e2e organizations exactly as they were"

# Both families on one database: each teardown removes ITS scope only.
new_db g2 "$E2E_BASE"; db="$DB"; run_loader "$db" "$DEMO_SEED"
demo_before="$(org_hash "$db" demo)"
run_loader "$db" "$E2E_DOWN"
check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "$E2E_ORGS")" "0/0" "e2e teardown removes the e2e data when demo data is also there"
check "$(sql "$db" "$DEMO_ORG")/$(sql "$db" "$DEMO_USER")/$(org_hash "$db" demo)" "1/1/$demo_before" "e2e teardown leaves the demo data exactly as it was"
run_loader "$db" "$E2E_SEED"
check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "$DEMO_ORG")" "4/1" "e2e seed works next to demo data"

# An organization the browser tests create at run time: no members, only an invitation to a reserved address.
new_db g3 "$E2E_BASE"; db="$DB"
apply_sql "g3" "$db" "insert into public.organizations (name, slug) values ('E2E Hotel Nuevo', 'e2e-hotel-nuevo');
  select private.seed_system_roles((select id from public.organizations where slug = 'e2e-hotel-nuevo'));
  insert into public.invitations (organization_id, email, role_id, token_hash, expires_at, invited_by)
  values ((select id from public.organizations where slug = 'e2e-hotel-nuevo'), 'nuevo-dueno@e2e.invalid',
          (select r.id from public.roles r join public.organizations o on o.id = r.organization_id where o.slug = 'e2e-hotel-nuevo' and r.is_system and r.key = 'owner'), 'tok2', now() + interval '1 day',
          'e2e00000-0000-4000-8000-0000000000d0');" \
  && expect_value "g3: the run-time organization is there" "$db" "select count(*) from public.organizations where slug like 'e2e-%'" 3 && {
    run_loader "$db" "$E2E_DOWN"
    check "$(sql "$db" "$E2E_ORGS")/$(sql "$db" "select count(*) from public.invitations")" "0/0" "e2e teardown also removes an organization created by the tests (invitation to a reserved address)"
  }

# ======================================================================================================================
echo "== 6. organizations with bookings, guests, occupancy and payment links (foreign keys decide the order)"
# Everything the browser tests leave in an organization, written directly: property, accommodation, guest, booking, nights,
# occupancy of the booking, a payment link. Payments are added separately (they can never be deleted).
BOOKING_DATA="
do \$\$
declare org uuid := (select id from public.organizations where slug = 'e2e-org-a'); prop uuid; ut uuid; un uuid; g uuid; b uuid;
begin
  insert into public.properties (organization_id, name, slug) values (org, 'Test property', 'test-property') returning id into prop;
  insert into public.unit_types (organization_id, property_id, name, kind, max_guests, bedrooms) values (org, prop, 'Cabin', 'individual', 2, 1) returning id into ut;
  insert into public.units (organization_id, property_id, unit_type_id, name, sort_order) values (org, prop, ut, 'Cabin 1', 1) returning id into un;
  insert into public.guests (organization_id, full_name, phone, email) values (org, 'Test Guest', '123456', 'guest@e2e.invalid') returning id into g;
  insert into public.bookings (organization_id, property_id, unit_type_id, unit_id, guest_id, code, check_in, check_out, guests_count, total_minor, currency)
  values (org, prop, ut, un, g, 'ABC123', current_date + 10, current_date + 12, 2, 2000000, 'ARS') returning id into b;
  insert into public.booking_nights (organization_id, property_id, booking_id, night, price_minor) values (org, prop, b, current_date + 10, 1000000), (org, prop, b, current_date + 11, 1000000);
  insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind, booking_id) values (org, prop, un, daterange(current_date + 10, current_date + 12), 'booking', b);
  insert into public.payment_links (organization_id, property_id, booking_id, amount_minor, currency) values (org, prop, b, 600000, 'ARS');
end \$\$;"
PAYMENT_DATA="
do \$\$
declare org uuid := (select id from public.organizations where slug = 'e2e-org-a'); b record; p uuid;
begin
  select id, property_id into b from public.bookings where organization_id = org limit 1;
  insert into public.payments (organization_id, property_id, booking_id, kind, amount_minor, currency, method) values (org, b.property_id, b.id, 'payment', 600000, 'ARS', 'cash') returning id into p;
  insert into public.payments (organization_id, property_id, booking_id, kind, amount_minor, currency, method, reverses_payment_id) values (org, b.property_id, b.id, 'reversal', 600000, 'ARS', 'cash', p);
end \$\$;"
IDS_A="select '{' || string_agg(id::text, ',') || '}' from public.organizations where slug like 'e2e-%'"
# Rows left, in every table that has an organization_id column (found in the catalog, so a new table is covered), for the
# given organizations. audit_log is append-only and is not part of what a teardown removes.
rows_left() { # rows_left <db> <'{id,id}'>
  sql "$1" "select coalesce(sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I where organization_id = any (%L::uuid[])', c.table_name, '$2'), false, true, '')))[1]::text::bigint), 0)
              + (select count(*) from public.organizations where id = any ('$2'::uuid[]))
              from information_schema.columns c
             where c.table_schema = 'public' and c.column_name = 'organization_id' and c.table_name <> 'audit_log'
               and c.table_name in (select tablename from pg_tables where schemaname = 'public')"
}
fixture_counts() { sql "$1" "select (select count(*) from public.bookings) || '/' || (select count(*) from public.guests) || '/' || (select count(*) from public.unit_occupancy where booking_id is not null) || '/' || (select count(*) from public.payment_links) || '/' || (select count(*) from public.booking_nights) || '/' || (select count(*) from public.payments)"; }

new_db r1 "$E2E_BASE"; db="$DB"
apply_sql "r1" "$db" "$BOOKING_DATA" && expect_value "r1: the organization has 1 booking, 1 guest, 1 occupancy, 1 payment link, 2 nights, 0 payments" "$db" "select (select count(*) from public.bookings) || '/' || (select count(*) from public.guests) || '/' || (select count(*) from public.unit_occupancy where booking_id is not null) || '/' || (select count(*) from public.payment_links) || '/' || (select count(*) from public.booking_nights) || '/' || (select count(*) from public.payments)" "1/1/1/1/2/0" && {
  ids="$(sql "$db" "$IDS_A")"
  check "$(rows_left "$db" "$ids" | awk '{print ($1 > 0) ? "has rows" : "empty"}')" "has rows" "r1: the row counter sees the data it is supposed to count"
  run_loader "$db" "$E2E_DOWN"
  check "$(grep -c 'ERROR' "$WORK/out")" 0 "r1: the teardown ran without a single SQL error"
  check "$(rows_left "$db" "$ids")" 0 "r1: the teardown left no row of the test organizations in any organization table"
  check "$(fixture_counts "$db")" "0/0/0/0/0/0" "r1: bookings, guests, occupancy, payment links and nights are gone"
  check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "select count(*) from public.platform_owner")" "0/0" "r1: users and platform owner are gone too"
}
new_db r2 "$E2E_BASE"; db="$DB"
apply_sql "r2" "$db" "$BOOKING_DATA" && {
  ids="$(sql "$db" "$IDS_A")"
  run_loader "$db" "$E2E_SEED"
  check "$(grep -c 'ERROR' "$WORK/out")" 0 "r2: the seed ran on a database with bookings without a single SQL error"
  check "$(sql "$db" "$E2E_USERS")/$(sql "$db" "$E2E_ORGS")/$(sql "$db" "select count(*) from public.platform_owner")" "4/2/1" "r2: the seed can run again on that database and leaves 4 users, 2 organizations and the owner"
  check "$(fixture_counts "$db")" "0/0/0/0/0/0" "r2: the previous bookings, guests, occupancy and links were cleaned"
  check "$(rows_left "$db" "$ids")" 0 "r2: no row of the previous organizations remains"
}
# With a failure in the middle of the ordered deletes, the deletes that already ran are undone too.
new_db r3 "$E2E_BASE"; db="$DB"
apply_sql "r3" "$db" "$BOOKING_DATA" && inject_now "$db" public.bookings delete && failed_midway "teardown that fails while deleting the bookings" "$db" "$E2E_DOWN"
new_db r4 "$E2E_BASE"; db="$DB"
apply_sql "r4" "$db" "$BOOKING_DATA" && inject_now "$db" public.organizations delete && failed_midway "teardown that fails when it reaches the organizations" "$db" "$E2E_DOWN"
# Payments can never be deleted (rule 9). A test organization that has any is refused whole: explicit message, nothing changes.
new_db r5 "$E2E_BASE"; db="$DB"
apply_sql "r5" "$db" "$BOOKING_DATA $PAYMENT_DATA" && expect_value "r5: the organization has a payment and its reversal" "$db" "select count(*) from public.payments" 2 && {
  rejected "organization with a payment and a reversal, teardown" "$db" "$E2E_DOWN"
  check "$(grep -c 'immutable' "$WORK/out")" 1 "r5: the refusal explains that payments are immutable"
  rejected "organization with a payment and a reversal, seed" "$db" "$E2E_SEED"
  check "$(sql "$db" "select count(*) from public.payments")" 2 "r5: the payments are still there"
}

echo
echo "seed_guards: $PASSED passed, $FAILED failed"
[ "$FAILED" -eq 0 ]
