-- Phase 4 database tests: manual payments, reversals, balance, deposit setting.
--
-- Runs inside one transaction and always rolls back: it leaves no data behind.
-- Exit status is non-zero when any check fails (psql -v ON_ERROR_STOP=1).
begin;

create temp table t_ctx (key text primary key, val text) on commit drop;
create temp table t_results (id serial, name text, ok boolean, detail text) on commit drop;

create function pg_temp.ctx(k text) returns text language sql as
  $$ select val from t_ctx where key = k $$;
create function pg_temp.put(k text, v text) returns void language sql as
  $$ insert into t_ctx values (k, v) on conflict (key) do update set val = excluded.val $$;

-- Runs one statement as a signed-in user and returns its single text result,
-- or 'ERROR: <message>' when the database rejects it.
create function pg_temp.as_user(uid text, sql text, aal text default 'aal1', mfa_age_seconds integer default null)
returns text language plpgsql as $$
declare
  result text;
  amr jsonb := jsonb_build_array(jsonb_build_object('method', 'password',
                                                    'timestamp', extract(epoch from now())::bigint));
begin
  if mfa_age_seconds is not null then
    amr := amr || jsonb_build_object('method', 'totp',
                                     'timestamp', extract(epoch from now())::bigint - mfa_age_seconds);
  end if;
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', uid, 'role', 'authenticated', 'aal', aal, 'amr', amr)::text,
                     true);
  begin
    set local role authenticated;
    execute sql into result;
    reset role;
  exception when others then
    reset role;
    result := 'ERROR: ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(result, 'NULL');
end $$;

create function pg_temp.as_anon(sql text) returns text language plpgsql as $$
declare result text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    set local role anon;
    execute sql into result;
    reset role;
  exception when others then
    reset role;
    result := 'ERROR: ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(result, 'NULL');
end $$;

create function pg_temp.as_admin(sql text) returns text language plpgsql as $$
declare result text;
begin
  begin
    execute sql into result;
  exception when others then
    result := 'ERROR: ' || sqlerrm;
  end;
  return coalesce(result, 'NULL');
end $$;

create function pg_temp.is(name text, actual text, expected text) returns void language sql as
  $$ insert into t_results (name, ok, detail)
     values (name, actual is not distinct from expected,
             case when actual is distinct from expected
                  then 'expected ' || coalesce(expected, 'NULL') || ', got ' || coalesce(actual, 'NULL') end) $$;

create function pg_temp.fails(name text, actual text, pattern text default '') returns void language sql as
  $$ insert into t_results (name, ok, detail)
     values (name, actual like 'ERROR:%' and actual ilike '%' || pattern || '%',
             case when not (actual like 'ERROR:%' and actual ilike '%' || pattern || '%')
                  then 'expected error like "' || pattern || '", got ' || actual end) $$;

create function pg_temp.succeeds(name text, actual text) returns void language sql as
  $$ insert into t_results (name, ok, detail)
     values (name, actual not like 'ERROR:%', case when actual like 'ERROR:%' then actual end) $$;


-- ============================================================== fixtures

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'owner-a@test.invalid', now()),
  (gen_random_uuid(), 'recep-a@test.invalid', now()),
  (gen_random_uuid(), 'admin-a@test.invalid', now()),
  (gen_random_uuid(), 'owner-b@test.invalid', now()),
  (gen_random_uuid(), 'platform@test.invalid', now());
select pg_temp.put('uA',  (select id::text from auth.users where email = 'owner-a@test.invalid'));
select pg_temp.put('uR',  (select id::text from auth.users where email = 'recep-a@test.invalid'));
select pg_temp.put('uD',  (select id::text from auth.users where email = 'admin-a@test.invalid'));
select pg_temp.put('uB',  (select id::text from auth.users where email = 'owner-b@test.invalid'));
select pg_temp.put('uP',  (select id::text from auth.users where email = 'platform@test.invalid'));
delete from public.platform_owner;
insert into public.platform_owner (user_id) values (pg_temp.ctx('uP')::uuid);

select pg_temp.put('orgA', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org A', 'org-a-p4', 'starter')::text$q$, 'aal2', 0));
select pg_temp.put('orgB', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org B', 'org-b-p4', 'professional')::text$q$, 'aal2', 0));
select pg_temp.put('tokA', pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_invite_organization_owner(%L, %L)', pg_temp.ctx('orgA'), 'owner-a@test.invalid'), 'aal2', 0));
select pg_temp.put('tokB', pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_invite_organization_owner(%L, %L)', pg_temp.ctx('orgB'), 'owner-b@test.invalid'), 'aal2', 0));
select pg_temp.as_user(pg_temp.ctx('uA'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokA')));
select pg_temp.as_user(pg_temp.ctx('uB'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokB')));
select pg_temp.put('roleRecepA', (select id::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and key = 'receptionist'));
select pg_temp.put('roleAdminA', (select id::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and key = 'admin'));
select pg_temp.put('tokR', pg_temp.as_user(pg_temp.ctx('uA'),
  format('select public.create_invitation(%L, %L, true)', 'recep-a@test.invalid', pg_temp.ctx('roleRecepA'))));
select pg_temp.put('tokD', pg_temp.as_user(pg_temp.ctx('uA'),
  format('select public.create_invitation(%L, %L, true)', 'admin-a@test.invalid', pg_temp.ctx('roleAdminA'))));
select pg_temp.as_user(pg_temp.ctx('uR'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokR')));
select pg_temp.as_user(pg_temp.ctx('uD'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokD')));

select pg_temp.put('pA', pg_temp.as_user(pg_temp.ctx('uA'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Cabanas A'', ''cabanas-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.put('pB', pg_temp.as_user(pg_temp.ctx('uB'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Hotel B'', ''hotel-b'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.succeeds('fixtures: property A', pg_temp.ctx('pA'));
select pg_temp.succeeds('fixtures: property B', pg_temp.ctx('pB'));

-- ================================================================= fixtures

select pg_temp.put('tA', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Cabana', 'individual', 4) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name) values (%L, %L, %L, 'Cabana 1') returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor) values (%L, %L, %L, 'Base', 10000) returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.put('b1', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.create_booking(%L, current_date + 1, current_date + 4, 2, 'Ana Perez', '1155550001')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.succeeds('fixtures: a 30000 booking', pg_temp.ctx('b1'));

-- ============================================================== deposit setting

select pg_temp.is('deposit: defaults to 30 percent',
  (select deposit_percent::text from public.properties where id = pg_temp.ctx('pA')::uuid), '30');
select pg_temp.succeeds('deposit: an owner changes it',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$update public.properties set deposit_percent = 50 where id = %L returning 'x'$q$, pg_temp.ctx('pA'))));
select pg_temp.fails('deposit: more than 100 is refused',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$update public.properties set deposit_percent = 101 where id = %L returning 'x'$q$, pg_temp.ctx('pA'))), 'deposit_percent');
select pg_temp.is('deposit: a receptionist cannot change it',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$with u as (update public.properties set deposit_percent = 0 where id = %L returning 1) select count(*)::text from u$q$, pg_temp.ctx('pA'))), '0');

-- ================================================================== recording

select pg_temp.put('p1', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.record_payment(%L, 9000, 'cash', 'seña')::text$q$, pg_temp.ctx('b1'))));
select pg_temp.succeeds('record: a receptionist records a deposit', pg_temp.ctx('p1'));
select pg_temp.is('record: the booking balance reflects it',
  (select private.booking_paid(pg_temp.ctx('b1')::uuid)::text), '9000');
select pg_temp.is('record: the currency comes from the booking',
  (select currency from public.payments where id = pg_temp.ctx('p1')::uuid), 'ARS');
select pg_temp.is('record: the author is kept',
  (select recorded_by::text from public.payments where id = pg_temp.ctx('p1')::uuid), pg_temp.ctx('uR'));
select pg_temp.fails('record: cannot pay more than the balance',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, 21001, 'cash')::text$q$, pg_temp.ctx('b1'))), 'exceeds_balance');
select pg_temp.fails('record: zero is refused',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, 0, 'cash')::text$q$, pg_temp.ctx('b1'))), 'invalid_amount');
select pg_temp.fails('record: negative is refused',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, -5, 'cash')::text$q$, pg_temp.ctx('b1'))), 'invalid_amount');
select pg_temp.fails('record: unknown methods are refused',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, 100, 'bitcoin')::text$q$, pg_temp.ctx('b1'))), 'invalid_method');
select pg_temp.succeeds('record: the exact balance can be paid',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, 21000, 'transfer')::text$q$, pg_temp.ctx('b1'))));
select pg_temp.is('record: a fully paid booking has no balance',
  (select (total_minor - private.booking_paid(id))::text from public.bookings where id = pg_temp.ctx('b1')::uuid), '0');
select pg_temp.fails('record: nothing more can be paid',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, 1, 'cash')::text$q$, pg_temp.ctx('b1'))), 'exceeds_balance');

-- ================================================================ isolation

select pg_temp.fails('isolation: another organization cannot record a payment',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.record_payment(%L, 100, 'cash')::text$q$, pg_temp.ctx('b1'))), 'forbidden');
select pg_temp.fails('isolation: another organization cannot reverse one',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.reverse_payment(%L)::text$q$, pg_temp.ctx('p1'))), 'forbidden');
select pg_temp.is('isolation: organization B sees no payments',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.payments'), '0');
select pg_temp.is('isolation: a receptionist reads the payments',
  pg_temp.as_user(pg_temp.ctx('uR'), 'select count(*)::text from public.payments'), '2');
select pg_temp.fails('isolation: anonymous cannot read payments',
  pg_temp.as_anon('select count(*)::text from public.payments'), 'permission denied');
select pg_temp.fails('isolation: anonymous cannot record',
  pg_temp.as_anon(format($q$select public.record_payment(%L, 100, 'cash')::text$q$, pg_temp.ctx('b1'))), 'permission denied');

-- ====================================================== tables written by functions

select pg_temp.fails('writes: members cannot insert payments directly',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format($q$insert into public.payments (organization_id, property_id, booking_id, kind, amount_minor, currency, method)
              values (%L, %L, %L, 'payment', 1, 'ARS', 'cash') returning 'x'$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('b1'))),
  'permission denied');
select pg_temp.fails('writes: members cannot update payments',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$update public.payments set amount_minor = 1 where id = %L returning 'x'$q$, pg_temp.ctx('p1'))), 'permission denied');
select pg_temp.fails('writes: payments cannot be edited even by the database owner',
  pg_temp.as_admin(format($q$update public.payments set amount_minor = 1 where id = %L returning 'x'$q$, pg_temp.ctx('p1'))), 'payments_are_immutable');
select pg_temp.fails('writes: payments cannot be deleted even by the database owner',
  pg_temp.as_admin(format($q$delete from public.payments where id = %L returning 'x'$q$, pg_temp.ctx('p1'))), 'payments_are_immutable');

-- ================================================================== reversals

select pg_temp.fails('reverse: a receptionist cannot refund',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.reverse_payment(%L)::text$q$, pg_temp.ctx('p1'))), 'forbidden');
select pg_temp.put('r1', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$select public.reverse_payment(%L, 'se cargó mal')::text$q$, pg_temp.ctx('p1'))));
select pg_temp.succeeds('reverse: an administrator reverses a payment', pg_temp.ctx('r1'));
select pg_temp.is('reverse: the balance goes back up',
  (select private.booking_paid(pg_temp.ctx('b1')::uuid)::text), '21000');
select pg_temp.is('reverse: the original payment is intact',
  (select amount_minor::text from public.payments where id = pg_temp.ctx('p1')::uuid), '9000');
select pg_temp.is('reverse: the reversal points at the original',
  (select reverses_payment_id::text from public.payments where id = pg_temp.ctx('r1')::uuid), pg_temp.ctx('p1'));
select pg_temp.fails('reverse: a payment is reversed only once',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$select public.reverse_payment(%L)::text$q$, pg_temp.ctx('p1'))), 'already_reversed');
select pg_temp.fails('reverse: a reversal cannot be reversed',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$select public.reverse_payment(%L)::text$q$, pg_temp.ctx('r1'))), 'already_reversed');
select pg_temp.succeeds('reverse: the freed balance can be paid again',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, 9000, 'card')::text$q$, pg_temp.ctx('b1'))));

-- ============================================================ cancelled bookings

select pg_temp.put('b2', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.create_booking(%L, current_date + 10, current_date + 12, 2, 'Beto Gomez', '1155550002')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.cancel_booking(%L)::text$q$, pg_temp.ctx('b2')));
select pg_temp.fails('cancelled: no payment can be added',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, 100, 'cash')::text$q$, pg_temp.ctx('b2'))), 'booking_cancelled');

-- ==================================================================== suspended

update public.organizations set status = 'suspended' where id = pg_temp.ctx('orgA')::uuid;
select pg_temp.fails('suspended: no payments',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.record_payment(%L, 100, 'cash')::text$q$, pg_temp.ctx('b1'))), 'organization_suspended');
select pg_temp.fails('suspended: no reversals',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$select public.reverse_payment(%L)::text$q$, pg_temp.ctx('p1'))), 'organization_suspended');
update public.organizations set status = 'active' where id = pg_temp.ctx('orgA')::uuid;

-- ================================================================== audit

select pg_temp.is('audit: payments are logged',
  (select (count(*) > 0)::text from public.audit_log where entity_type = 'payments' and organization_id = pg_temp.ctx('orgA')::uuid), 'true');
select pg_temp.is('audit: amounts and references never reach the log',
  (select count(*)::text from public.audit_log
    where entity_type = 'payments' and (metadata::text like '%amount_minor%' or metadata::text like '%se cargó mal%' or metadata::text like '%seña%')), '0');

-- ================================================================ summary

select name, detail from t_results where not ok order by id;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t_results;

do $$
declare
  passed integer;
  failed integer;
  report text;
begin
  select count(*) filter (where ok), count(*) filter (where not ok) into passed, failed from t_results;
  select string_agg(name || ' -> ' || coalesce(detail, ''), E'\n') into report from t_results where not ok;
  if failed > 0 then
    raise exception E'% passed, % FAILED\n%', passed, failed, report;
  elsif coalesce(current_setting('app.tests_always_raise', true), '') = 'on' then
    raise exception 'ALL % CHECKS PASSED (raised on purpose to roll back)', passed;
  end if;
end $$;

rollback;
