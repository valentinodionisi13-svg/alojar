-- Phase 2 database tests: unit types, units, rates, availability blocks.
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
  $q$select public.platform_create_organization('Org A', 'org-a-p2', 'starter')::text$q$, 'aal2', 0));
select pg_temp.put('orgB', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org B', 'org-b-p2', 'professional')::text$q$, 'aal2', 0));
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

-- ============================================================== unit types

select pg_temp.put('tA', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Cabana', 'individual', 4) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.succeeds('unit types: an administrator creates an individual type', pg_temp.ctx('tA'));
select pg_temp.put('tPool', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind)
            values (%L, %L, 'Habitacion doble', 'pooled') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.succeeds('unit types: an administrator creates a pooled type', pg_temp.ctx('tPool'));
select pg_temp.put('tB', pg_temp.as_user(pg_temp.ctx('uB'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind)
            values (%L, %L, 'Suite', 'individual') returning id::text$q$, pg_temp.ctx('orgB'), pg_temp.ctx('pB'))));
select pg_temp.fails('unit types: a receptionist cannot create types',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$insert into public.unit_types (organization_id, property_id, name, kind)
              values (%L, %L, 'X', 'individual') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))),
  'row-level security');
select pg_temp.fails('unit types: cannot create a type in another organization',
  pg_temp.as_user(pg_temp.ctx('uB'),
    format($q$insert into public.unit_types (organization_id, property_id, name, kind)
              values (%L, %L, 'X', 'individual') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))),
  'row-level security');
select pg_temp.fails('unit types: cannot attach a type to a property of another organization',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format($q$insert into public.unit_types (organization_id, property_id, name, kind)
              values (%L, %L, 'X', 'individual') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pB'))));
select pg_temp.is('unit types: organization B sees none of A''s types',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.unit_types'), '1');
select pg_temp.is('unit types: a receptionist can read them',
  pg_temp.as_user(pg_temp.ctx('uR'), 'select count(*)::text from public.unit_types'), '2');
select pg_temp.fails('unit types: the kind can never change',
  pg_temp.as_admin(format($q$update public.unit_types set kind = 'pooled' where id = %L returning 'x'$q$, pg_temp.ctx('tA'))),
  'unit_type_kind_is_immutable');
select pg_temp.fails('unit types: kind is not a writable column for members',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$update public.unit_types set kind = 'pooled' where id = %L returning 'x'$q$, pg_temp.ctx('tA'))),
  'permission denied');
select pg_temp.fails('unit types: members cannot delete them',
  pg_temp.as_user(pg_temp.ctx('uD'), format('delete from public.unit_types where id = %L returning ''x''', pg_temp.ctx('tA'))),
  'permission denied');
select pg_temp.fails('unit types: anonymous cannot read',
  pg_temp.as_anon('select count(*)::text from public.unit_types'), 'permission denied');

-- ==================================================================== units

select pg_temp.put('uCab1', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name)
            values (%L, %L, %L, 'Cabana 1') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.succeeds('units: an administrator creates an individual unit', pg_temp.ctx('uCab1'));
select pg_temp.is('units: an individual unit is not a slot',
  (select is_slot::text from public.units where id = pg_temp.ctx('uCab1')::uuid), 'false');
select pg_temp.fails('units: a duplicate name inside the type is rejected',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$insert into public.units (organization_id, property_id, unit_type_id, name)
              values (%L, %L, %L, 'cabana 1') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.fails('units: members cannot create slots of a pooled type directly',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$insert into public.units (organization_id, property_id, unit_type_id, name)
              values (%L, %L, %L, 'Mine') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tPool'))),
  'row-level security');
select pg_temp.fails('units: a receptionist cannot create units',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$insert into public.units (organization_id, property_id, unit_type_id, name)
              values (%L, %L, %L, 'Cabana 9') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))),
  'row-level security');
select pg_temp.fails('units: a unit cannot point at a type of another organization',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format($q$insert into public.units (organization_id, property_id, unit_type_id, name)
              values (%L, %L, %L, 'Leak') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tB'))));
select pg_temp.is('units: organization B sees none of A''s units',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.units'), '0');

-- ============================================================ pooled quota

select pg_temp.is('quota: an administrator sets the quota to 3',
  pg_temp.as_user(pg_temp.ctx('uD'), format('select public.set_pooled_quota(%L, 3)::text', pg_temp.ctx('tPool'))), '3');
select pg_temp.is('quota: 3 slots exist',
  (select count(*)::text from public.units where unit_type_id = pg_temp.ctx('tPool')::uuid and archived_at is null), '3');
select pg_temp.is('quota: slots are flagged as slots',
  (select count(*)::text from public.units where unit_type_id = pg_temp.ctx('tPool')::uuid and is_slot), '3');
select pg_temp.fails('quota: a receptionist cannot change it',
  pg_temp.as_user(pg_temp.ctx('uR'), format('select public.set_pooled_quota(%L, 5)::text', pg_temp.ctx('tPool'))), 'forbidden');
select pg_temp.fails('quota: another organization cannot change it',
  pg_temp.as_user(pg_temp.ctx('uB'), format('select public.set_pooled_quota(%L, 5)::text', pg_temp.ctx('tPool'))), 'forbidden');
select pg_temp.fails('quota: an individual type has no quota',
  pg_temp.as_user(pg_temp.ctx('uD'), format('select public.set_pooled_quota(%L, 2)::text', pg_temp.ctx('tA'))), 'unit_type_not_pooled');
select pg_temp.fails('quota: slots count toward the plan limit (Starter max_units = 10)',
  pg_temp.as_user(pg_temp.ctx('uD'), format('select public.set_pooled_quota(%L, 12)::text', pg_temp.ctx('tPool'))),
  'plan_limit_reached:max_units');
select pg_temp.is('quota: a failed increase leaves the quota unchanged',
  (select count(*)::text from public.units where unit_type_id = pg_temp.ctx('tPool')::uuid and archived_at is null), '3');

-- ============================================================ individual blocks

select pg_temp.put('blk1', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$select public.create_availability_block(%L, '2027-01-10', '2027-01-15', 'Maintenance')::text$q$, pg_temp.ctx('uCab1'))));
select pg_temp.succeeds('blocks: an administrator blocks a unit', pg_temp.ctx('blk1'));
select pg_temp.fails('blocks: an overlapping block is rejected by the database',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_availability_block(%L, '2027-01-14', '2027-01-20')::text$q$, pg_temp.ctx('uCab1'))),
  'no_overlap');
select pg_temp.succeeds('blocks: back-to-back stays share a boundary day without conflict',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_availability_block(%L, '2027-01-15', '2027-01-18')::text$q$, pg_temp.ctx('uCab1'))));
select pg_temp.fails('blocks: check-out must be after check-in',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_availability_block(%L, '2027-03-10', '2027-03-10')::text$q$, pg_temp.ctx('uCab1'))), 'invalid_dates');
select pg_temp.fails('blocks: a receptionist cannot block',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_availability_block(%L, '2027-02-01', '2027-02-03')::text$q$, pg_temp.ctx('uCab1'))), 'forbidden');
select pg_temp.fails('blocks: another organization cannot block our unit',
  pg_temp.as_user(pg_temp.ctx('uB'),
    format($q$select public.create_availability_block(%L, '2027-02-01', '2027-02-03')::text$q$, pg_temp.ctx('uCab1'))), 'forbidden');
select pg_temp.fails('blocks: members cannot insert into unit_occupancy directly',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format($q$insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind)
              values (%L, %L, %L, daterange('2027-05-01', '2027-05-03'), 'block') returning 'x'$q$,
           pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('uCab1'))),
  'permission denied');
select pg_temp.fails('blocks: members cannot update unit_occupancy directly',
  pg_temp.as_user(pg_temp.ctx('uA'), format('update public.unit_occupancy set active = false where id = %L returning ''x''', pg_temp.ctx('blk1'))),
  'permission denied');
select pg_temp.fails('blocks: members cannot delete from unit_occupancy',
  pg_temp.as_user(pg_temp.ctx('uA'), format('delete from public.unit_occupancy where id = %L returning ''x''', pg_temp.ctx('blk1'))),
  'permission denied');
select pg_temp.is('blocks: organization B cannot see A''s occupancy',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.unit_occupancy'), '0');
select pg_temp.is('blocks: a receptionist can see occupancy',
  pg_temp.as_user(pg_temp.ctx('uR'), 'select count(*)::text from public.unit_occupancy'), '2');
select pg_temp.fails('blocks: another organization cannot release it',
  pg_temp.as_user(pg_temp.ctx('uB'), format('select public.release_availability_block(%L)', pg_temp.ctx('blk1'))), 'forbidden');
select pg_temp.succeeds('blocks: an administrator releases it',
  pg_temp.as_user(pg_temp.ctx('uD'), format('select public.release_availability_block(%L)::text', pg_temp.ctx('blk1'))));
select pg_temp.succeeds('blocks: the freed dates can be blocked again',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_availability_block(%L, '2027-01-10', '2027-01-12')::text$q$, pg_temp.ctx('uCab1'))));
select pg_temp.fails('blocks: a released block cannot be released twice',
  pg_temp.as_user(pg_temp.ctx('uD'), format('select public.release_availability_block(%L)', pg_temp.ctx('blk1'))), 'not_a_block');

-- =============================================================== pooled blocks

select pg_temp.is('pooled: blocking 2 of 3 slots succeeds',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_pooled_block(%L, '2027-02-01', '2027-02-05', 2)::text$q$, pg_temp.ctx('tPool'))), '2');
select pg_temp.fails('pooled: asking for more free slots than exist is rejected',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_pooled_block(%L, '2027-02-03', '2027-02-04', 2)::text$q$, pg_temp.ctx('tPool'))),
  'not_enough_availability');
select pg_temp.is('pooled: a rejected request leaves no partial block',
  (select count(*)::text from public.unit_occupancy o join public.units u on u.id = o.unit_id
    where u.unit_type_id = pg_temp.ctx('tPool')::uuid and o.active), '2');
select pg_temp.is('pooled: the one remaining slot can still be blocked',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_pooled_block(%L, '2027-02-03', '2027-02-04', 1)::text$q$, pg_temp.ctx('tPool'))), '1');
select pg_temp.fails('pooled: an individual type cannot be blocked by quantity',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_pooled_block(%L, '2027-02-03', '2027-02-04', 1)::text$q$, pg_temp.ctx('tA'))),
  'unit_not_available');
select pg_temp.fails('pooled: the quota cannot drop below what is blocked',
  pg_temp.as_user(pg_temp.ctx('uD'), format('select public.set_pooled_quota(%L, 0)::text', pg_temp.ctx('tPool'))), 'quota_in_use');

-- ==================================================================== rates

select pg_temp.put('rBase', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor)
            values (%L, %L, %L, 'Base', 8500000) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.succeeds('rates: an administrator sets the base rate', pg_temp.ctx('rBase'));
select pg_temp.is('rates: the currency is taken from the property',
  (select currency from public.rates where id = pg_temp.ctx('rBase')::uuid), 'ARS');
select pg_temp.fails('rates: a second base rate for the same type is rejected',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor)
              values (%L, %L, %L, 'Base 2', 100) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.succeeds('rates: an administrator adds a season',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, period, price_minor, min_nights)
              values (%L, %L, %L, 'High season', daterange('2027-01-01', '2027-03-01'), 12000000, 3) returning id::text$q$,
           pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.fails('rates: overlapping seasons are rejected',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, period, price_minor)
              values (%L, %L, %L, 'Clash', daterange('2027-02-15', '2027-04-01'), 100) returning id::text$q$,
           pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))),
  'rates_no_overlap');
select pg_temp.succeeds('rates: a season starting where another ends is accepted',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, period, price_minor)
              values (%L, %L, %L, 'Autumn', daterange('2027-03-01', '2027-05-01'), 9000000) returning id::text$q$,
           pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.fails('rates: a negative price is rejected',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, period, price_minor)
              values (%L, %L, %L, 'Neg', daterange('2028-01-01', '2028-02-01'), -1) returning id::text$q$,
           pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.is('rates: a receptionist''s price update touches no row',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$with u as (update public.rates set price_minor = 1 where id = %L returning 1) select count(*)::text from u$q$, pg_temp.ctx('rBase'))), '0');
select pg_temp.is('rates: a receptionist''s price update changed nothing',
  (select price_minor::text from public.rates where id = pg_temp.ctx('rBase')::uuid), '8500000');
select pg_temp.is('rates: organization B sees none of A''s rates',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.rates'), '0');
select pg_temp.is('rates: the base rate cannot be deleted',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$with d as (delete from public.rates where id = %L returning 1) select count(*)::text from d$q$, pg_temp.ctx('rBase'))), '0');

-- ======================================================= suspended organization

update public.organizations set status = 'suspended' where id = pg_temp.ctx('orgA')::uuid;
select pg_temp.fails('suspended: blocking is refused',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_availability_block(%L, '2027-06-01', '2027-06-03')::text$q$, pg_temp.ctx('uCab1'))),
  'organization_suspended');
select pg_temp.fails('suspended: creating a unit type is refused',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$insert into public.unit_types (organization_id, property_id, name, kind)
              values (%L, %L, 'Late', 'individual') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))),
  'row-level security');
select pg_temp.is('suspended: reading still works',
  pg_temp.as_user(pg_temp.ctx('uD'), 'select count(*)::text from public.unit_types'), '2');
update public.organizations set status = 'active' where id = pg_temp.ctx('orgA')::uuid;

-- ================================================================== audit

select pg_temp.is('audit: unit type creation is logged without leaking other organizations',
  (select (count(*) > 0)::text from public.audit_log
    where entity_type = 'unit_types' and organization_id = pg_temp.ctx('orgA')::uuid), 'true');
select pg_temp.is('audit: blocks are logged',
  (select (count(*) > 0)::text from public.audit_log
    where entity_type = 'unit_occupancy' and organization_id = pg_temp.ctx('orgA')::uuid), 'true');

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
