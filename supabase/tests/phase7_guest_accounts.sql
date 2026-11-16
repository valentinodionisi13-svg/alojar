-- Phase 7 database tests: guest accounts (ADR 0024) - mandatory at booking, own-bookings view, leak checks.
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


create function pg_temp.as_service(sql text) returns text language plpgsql as $$
declare result text;
begin
  begin
    set local role service_role;
    execute sql into result;
    reset role;
  exception when others then
    reset role;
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
  $q$select public.platform_create_organization('Org A', 'org-a-pc', 'starter')::text$q$, 'aal2', 0));
select pg_temp.put('orgB', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org B', 'org-b-pc', 'professional')::text$q$, 'aal2', 0));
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
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Cabanas A'', ''cabanas-pc-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.put('pB', pg_temp.as_user(pg_temp.ctx('uB'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Hotel B'', ''hotel-pc-b'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.succeeds('fixtures: property A', pg_temp.ctx('pA'));
select pg_temp.succeeds('fixtures: property B', pg_temp.ctx('pB'));

-- ================================================================= more fixtures
select pg_temp.put('tA', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Cabana', 'individual', 4) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.put('tB', pg_temp.as_user(pg_temp.ctx('uB'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Habitacion', 'individual', 2) returning id::text$q$, pg_temp.ctx('orgB'), pg_temp.ctx('pB'))));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name) values (%L, %L, %L, 'Cabana 1') returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name) values (%L, %L, %L, 'Cabana 2') returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor) values (%L, %L, %L, 'Base', 10000) returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.succeeds('fixtures: unit type B', pg_temp.ctx('tB'));

-- ================================================================== sites and settings
select pg_temp.succeeds('setup: site A is published',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.property_sites (organization_id, property_id, subdomain, published)
    values (%L, %L, 'cabanas-cuentas', true) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.succeeds('setup: site B is published',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$insert into public.property_sites (organization_id, property_id, subdomain, published)
    values (%L, %L, 'hotel-cuentas', true) returning id::text$q$, pg_temp.ctx('orgB'), pg_temp.ctx('pB'))));
update public.properties set deposit_percent = 30 where id in (pg_temp.ctx('pA')::uuid, pg_temp.ctx('pB')::uuid);
insert into public.payment_settings (organization_id, accept_mercadopago, accept_transfer, transfer_alias, whatsapp_phone)
values (pg_temp.ctx('orgA')::uuid, false, true, 'cabanas.alias', '5491155550000'),
       (pg_temp.ctx('orgB')::uuid, false, true, 'hotel.alias', '5491155551111');
select pg_temp.as_user(pg_temp.ctx('uB'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name) values (%L, %L, %L, 'Hab 1') returning id::text$q$,
         pg_temp.ctx('orgB'), pg_temp.ctx('pB'), pg_temp.ctx('tB')));
select pg_temp.as_user(pg_temp.ctx('uB'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor) values (%L, %L, %L, 'Base', 20000) returning id::text$q$,
         pg_temp.ctx('orgB'), pg_temp.ctx('pB'), pg_temp.ctx('tB')));

-- ================================================================== guest users
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  (gen_random_uuid(), 'ana@guest.invalid', now(), '{"first_name":"Ana","last_name":"Gomez","phone":"+5491155550001"}'),
  (gen_random_uuid(), 'beto@guest.invalid', now(), '{"first_name":"Beto","last_name":"Diaz","phone":"+5491155550002"}'),
  (gen_random_uuid(), 'sin-verificar@guest.invalid', null, '{"first_name":"Sin","last_name":"Verificar","phone":"+5491155550003"}'),
  (gen_random_uuid(), 'sin-datos@guest.invalid', now(), '{}');
select pg_temp.put('gAna', (select id::text from auth.users where email = 'ana@guest.invalid'));
select pg_temp.put('gBeto', (select id::text from auth.users where email = 'beto@guest.invalid'));
select pg_temp.put('gUnv', (select id::text from auth.users where email = 'sin-verificar@guest.invalid'));
select pg_temp.put('gNoData', (select id::text from auth.users where email = 'sin-datos@guest.invalid'));

-- ================================================================== creating the account
select pg_temp.fails('account: anonymous cannot create one',
  pg_temp.as_anon($q$select public.create_guest_account()::text$q$), 'permission denied');
select pg_temp.fails('account: an unverified email cannot create one',
  pg_temp.as_user(pg_temp.ctx('gUnv'), $q$select public.create_guest_account()::text$q$), 'email_not_verified');
select pg_temp.fails('account: missing sign-up data is refused',
  pg_temp.as_user(pg_temp.ctx('gNoData'), $q$select public.create_guest_account()::text$q$), 'invalid_guest');
select pg_temp.succeeds('account: Ana creates hers',
  pg_temp.as_user(pg_temp.ctx('gAna'), $q$select public.create_guest_account()::text$q$));
select pg_temp.succeeds('account: creating it twice is harmless',
  pg_temp.as_user(pg_temp.ctx('gAna'), $q$select public.create_guest_account()::text$q$));
select pg_temp.succeeds('account: Beto creates his',
  pg_temp.as_user(pg_temp.ctx('gBeto'), $q$select public.create_guest_account()::text$q$));
select pg_temp.fails('account: the platform owner cannot be a guest',
  pg_temp.as_user(pg_temp.ctx('uP'), $q$select public.create_guest_account()::text$q$), 'panel_user_cannot_be_guest');
select pg_temp.fails('account: an organization owner cannot be a guest',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.create_guest_account()::text$q$), 'panel_user_cannot_be_guest');
select pg_temp.fails('account: nobody inserts a row directly',
  pg_temp.as_user(pg_temp.ctx('gNoData'), format($q$insert into public.guest_accounts (user_id, first_name, last_name, phone) values (%L, 'A', 'B', '12345')$q$, pg_temp.ctx('gNoData'))), 'permission denied');

-- ================================================================== leak checks on guest_accounts
select pg_temp.is('leak: a guest sees only their own account row',
  pg_temp.as_user(pg_temp.ctx('gAna'), $q$select count(*)::text from public.guest_accounts$q$), '1');
select pg_temp.is('leak: an organization owner sees no guest accounts',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select count(*)::text from public.guest_accounts$q$), '0');
select pg_temp.is('leak: the platform owner sees no guest accounts through the table',
  pg_temp.as_user(pg_temp.ctx('uP'), $q$select count(*)::text from public.guest_accounts$q$, 'aal2', 0), '0');
select pg_temp.fails('leak: anonymous cannot read guest accounts',
  pg_temp.as_anon($q$select count(*)::text from public.guest_accounts$q$), 'permission denied');
select pg_temp.is('account: a guest can edit their own phone',
  pg_temp.as_user(pg_temp.ctx('gAna'), $q$with u as (update public.guest_accounts set phone = '+5491155559999' returning 1) select count(*)::text from u$q$), '1');
select pg_temp.is('account: a guest cannot edit someone else''s row (no row matches)',
  pg_temp.as_user(pg_temp.ctx('gAna'), format($q$with u as (update public.guest_accounts set phone = '+5491100000000' where user_id = %L returning 1) select count(*)::text from u$q$, pg_temp.ctx('gBeto'))), '0');
select pg_temp.fails('account: the id of a row cannot be changed',
  pg_temp.as_user(pg_temp.ctx('gAna'), $q$update public.guest_accounts set user_id = gen_random_uuid()$q$), 'permission denied');
update public.guest_accounts set phone = '+5491155550001' where user_id = pg_temp.ctx('gAna')::uuid;

-- ================================================================== booking needs an account
select pg_temp.fails('booking: the anonymous function can no longer be called from outside',
  pg_temp.as_anon(format($q$select public.site_create_booking('cabanas-cuentas', %L, current_date + 30, current_date + 32, 2, 'X', '1155550009', '', 'transfer')::text$q$, pg_temp.ctx('tA'))), 'permission denied');
select pg_temp.fails('booking: a signed-in guest cannot call it directly either',
  pg_temp.as_user(pg_temp.ctx('gAna'), format($q$select public.site_create_booking('cabanas-cuentas', %L, current_date + 30, current_date + 32, 2, 'X', '1155550009', '', 'transfer')::text$q$, pg_temp.ctx('tA'))), 'permission denied');
select pg_temp.fails('booking: anonymous cannot book',
  pg_temp.as_anon(format($q$select public.account_create_booking('cabanas-cuentas', %L, current_date + 30, current_date + 32, 2, 'transfer')::text$q$, pg_temp.ctx('tA'))), 'permission denied');
select pg_temp.fails('booking: an email that is not verified cannot book',
  pg_temp.as_user(pg_temp.ctx('gUnv'), format($q$select public.account_create_booking('cabanas-cuentas', %L, current_date + 30, current_date + 32, 2, 'transfer')::text$q$, pg_temp.ctx('tA'))), 'guest_account_required');
select pg_temp.fails('booking: a verified user without an account cannot book',
  pg_temp.as_user(pg_temp.ctx('gNoData'), format($q$select public.account_create_booking('cabanas-cuentas', %L, current_date + 30, current_date + 32, 2, 'transfer')::text$q$, pg_temp.ctx('tA'))), 'guest_account_required');
select pg_temp.fails('booking: a panel user is not a guest',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$select public.account_create_booking('cabanas-cuentas', %L, current_date + 30, current_date + 32, 2, 'transfer')::text$q$, pg_temp.ctx('tA'))), 'guest_account_required');

select pg_temp.put('bAna', pg_temp.as_user(pg_temp.ctx('gAna'), format(
  $q$select (public.account_create_booking('cabanas-cuentas', %L, current_date + 30, current_date + 32, 2, 'transfer') ->> 'booking_id')$q$, pg_temp.ctx('tA'))));
select pg_temp.succeeds('booking: Ana books with her account', pg_temp.ctx('bAna'));
select pg_temp.put('bBeto', pg_temp.as_user(pg_temp.ctx('gBeto'), format(
  $q$select (public.account_create_booking('hotel-cuentas', %L, current_date + 30, current_date + 31, 1, 'transfer') ->> 'booking_id')$q$, pg_temp.ctx('tB'))));
select pg_temp.succeeds('booking: Beto books in another organization with the same kind of account', pg_temp.ctx('bBeto'));
select pg_temp.put('bAna2', pg_temp.as_user(pg_temp.ctx('gAna'), format(
  $q$select (public.account_create_booking('hotel-cuentas', %L, current_date + 40, current_date + 41, 1, 'transfer') ->> 'booking_id')$q$, pg_temp.ctx('tB'))));
select pg_temp.succeeds('booking: the same account books in a second organization', pg_temp.ctx('bAna2'));

select pg_temp.is('booking: the guest data comes from the account, not from the request',
  (select g.full_name || '|' || g.phone || '|' || g.email from public.guests g join public.bookings b on b.guest_id = g.id where b.id = pg_temp.ctx('bAna')::uuid),
  'Ana Gomez|+5491155550001|ana@guest.invalid');
select pg_temp.is('booking: the guest row is linked to the account',
  (select (g.guest_account_id = pg_temp.ctx('gAna')::uuid)::text from public.guests g join public.bookings b on b.guest_id = g.id where b.id = pg_temp.ctx('bAna')::uuid), 'true');

-- ================================================================== the guest's own bookings
select pg_temp.is('mine: Ana sees her two bookings across organizations',
  pg_temp.as_user(pg_temp.ctx('gAna'), $q$select jsonb_array_length(public.my_guest_bookings())::text$q$), '2');
select pg_temp.is('mine: Beto sees only his own',
  pg_temp.as_user(pg_temp.ctx('gBeto'), $q$select jsonb_array_length(public.my_guest_bookings())::text$q$), '1');
select pg_temp.is('mine: a user without bookings sees none',
  pg_temp.as_user(pg_temp.ctx('gNoData'), $q$select jsonb_array_length(public.my_guest_bookings())::text$q$), '0');
select pg_temp.is('mine: Ana opens her booking',
  pg_temp.as_user(pg_temp.ctx('gAna'), format($q$select public.my_guest_booking(%L) ->> 'property_name'$q$, pg_temp.ctx('bAna'))), 'Cabanas A');
select pg_temp.is('mine: the detail has the nights of the stay',
  pg_temp.as_user(pg_temp.ctx('gAna'), format($q$select jsonb_array_length(public.my_guest_booking(%L) -> 'nights')::text$q$, pg_temp.ctx('bAna'))), '2');
select pg_temp.is('leak: Ana cannot open Beto''s booking',
  pg_temp.as_user(pg_temp.ctx('gAna'), format($q$select coalesce(public.my_guest_booking(%L)::text, 'none')$q$, pg_temp.ctx('bBeto'))), 'none');
select pg_temp.is('leak: an organization owner cannot read a guest''s bookings through the function',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$select coalesce(public.my_guest_booking(%L)::text, 'none')$q$, pg_temp.ctx('bAna'))), 'none');
select pg_temp.is('leak: an organization owner lists no guest bookings through the function',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select jsonb_array_length(public.my_guest_bookings())::text$q$), '0');
select pg_temp.fails('leak: anonymous cannot list bookings',
  pg_temp.as_anon($q$select public.my_guest_bookings()::text$q$), 'permission denied');
select pg_temp.is('leak: each owner still sees only the bookings of their own organization',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select count(*)::text from public.bookings$q$), '1');
select pg_temp.is('leak: organization B sees only its two',
  pg_temp.as_user(pg_temp.ctx('uB'), $q$select count(*)::text from public.bookings$q$), '2');

-- ================================================================== reserved subdomain
select pg_temp.fails('reserved: cuenta is refused as a property address',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.property_sites (organization_id, property_id, subdomain)
    values (%L, %L, 'cuenta') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))), 'check');

-- ================================================================== the legacy lookup keeps working
select pg_temp.is('legacy: code + last 4 phone digits still finds a booking made with an account',
  pg_temp.as_anon(format($q$select public.site_booking_lookup('cabanas-cuentas', %L, '0001') ->> 'status'$q$,
    (select code from public.bookings where id = pg_temp.ctx('bAna')::uuid))), 'pending_payment');

-- ================================================================== report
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
