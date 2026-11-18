-- Phase 8: privileges as Supabase really configures them, PUBLIC-inherited privileges, guests trigger.
-- Moved from the R-02 laboratory (docs/audit/R02_PERMISSION_REMEDIATION.md). It must run on a database that carries Supabase's
-- default privileges (00_supabase_default_privileges.sql, loaded by scripts/test-db.sh BEFORE the migrations) and it asserts the
-- DESIGN: the privileges the migrations intended, a guarded guests.guest_account_id, and new objects that are closed to anon,
-- authenticated and PUBLIC. Migrations 20261118000001 to 20261118000003 (M1, M1b, M2) give the repository that state.
-- Same conventions as the other phase files: one transaction, always rolls back, non-zero exit on any failure.
-- Scenario (set by scripts/test-db.sh with -v scenario=...; default: complete). The same checks run on three databases:
--   complete    every migration of the repository (R-02 up to M2b, decision D17 approved) on a database that carries Supabase's
--               default privileges: the real situation once everything is applied.
--   until_m3a   only M1, M1b, M2 and M3a (the state between the first batch and D17: service_role still has Supabase's defaults).
--   nodefaults  every migration on a database WITHOUT Supabase's defaults: what the design guarantees by itself.
\if :{?scenario}
\else
  \set scenario complete
\endif
select (:'scenario' = 'until_m3a') as is_until_m3a, (:'scenario' in ('complete', 'until_m3a', 'nodefaults')) as scenario_ok \gset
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


-- ============================================================== phase 8 helpers
-- Runs a command as a role and ALWAYS undoes it (the raise rolls back the sub-transaction), so an attack that
-- unexpectedly succeeds (for example TRUNCATE) cannot destroy the fixtures of the checks that follow.
create function pg_temp.as_user_cmd(uid text, sql text) returns text language plpgsql as $$
declare
  amr jsonb := jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint));
  result text;
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated', 'aal', 'aal1', 'amr', amr)::text, true);
  begin
    set local role authenticated;
    execute sql;
    raise exception using errcode = 'P0099', message = 'lab_rolled_back';
  exception
    when sqlstate 'P0099' then result := 'OK (command was allowed; undone)';
    when others then result := 'ERROR: ' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return result;
end $$;
create function pg_temp.as_anon_cmd(sql text) returns text language plpgsql as $$
declare result text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    set local role anon;
    execute sql;
    raise exception using errcode = 'P0099', message = 'lab_rolled_back';
  exception
    when sqlstate 'P0099' then result := 'OK (command was allowed; undone)';
    when others then result := 'ERROR: ' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return result;
end $$;

-- A role that belongs to nothing: it can only do what PUBLIC allows.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'zz_public_probe') then create role zz_public_probe nologin; end if;
end $$;

-- Effective privileges (has_*_privilege resolves PUBLIC, role membership and ownership).
create function pg_temp.effective() returns table (kind text, obj text, role text, priv text) language sql as $$
  with roles(r, label) as (values ('anon', 'anon'), ('authenticated', 'authenticated'), ('zz_public_probe', 'PUBLIC')),
  tprivs(p) as (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER'), ('MAINTAIN')),
  cprivs(p) as (values ('SELECT'), ('INSERT'), ('UPDATE'), ('REFERENCES'))
  select 'TABLE'::text, n.nspname || '.' || c.relname, label, p
    from pg_class c join pg_namespace n on n.oid = c.relnamespace, roles, tprivs
   where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f') and case when p = 'MAINTAIN' and current_setting('server_version_num')::int < 170000 then false else has_table_privilege(r, c.oid, p) end
  union all
  select 'COLUMN', n.nspname || '.' || c.relname || '.' || a.attname, label, p
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped, roles, cprivs
   where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm', 'f')
     and has_column_privilege(r, c.oid, a.attnum, p) and not has_table_privilege(r, c.oid, p)
  union all
  select 'FUNCTION', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', label, 'EXECUTE'
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace, roles
   where n.nspname in ('public', 'private') and p.prokind = 'f' and has_function_privilege(r, p.oid, 'EXECUTE')
  union all
  select 'SEQUENCE', n.nspname || '.' || c.relname, label, p
    from pg_class c join pg_namespace n on n.oid = c.relnamespace, roles, (values ('USAGE'), ('SELECT'), ('UPDATE')) sp(p)
   where n.nspname in ('public', 'private') and c.relkind = 'S' and has_sequence_privilege(r, c.oid, p)
  union all
  select 'SCHEMA', s.nspname, label, p
    from pg_namespace s, roles, (values ('USAGE'), ('CREATE')) sc(p)
   where s.nspname in ('public', 'private') and has_schema_privilege(r, s.oid, p)
$$;

-- The design, generated from the migrations run on a plain PostgreSQL (no Supabase default privileges).
create temp table t_expected (kind text, obj text, role text, priv text) on commit drop;
insert into t_expected values
('COLUMN','public.guest_accounts.first_name','authenticated','UPDATE'),
('COLUMN','public.guest_accounts.last_name','authenticated','UPDATE'),
('COLUMN','public.guest_accounts.phone','authenticated','UPDATE'),
('COLUMN','public.guests.email','authenticated','UPDATE'),
('COLUMN','public.guests.full_name','authenticated','UPDATE'),
('COLUMN','public.guests.phone','authenticated','UPDATE'),
('COLUMN','public.invitations.accepted_at','authenticated','SELECT'),
('COLUMN','public.invitations.all_properties','authenticated','SELECT'),
('COLUMN','public.invitations.created_at','authenticated','SELECT'),
('COLUMN','public.invitations.email','authenticated','SELECT'),
('COLUMN','public.invitations.expires_at','authenticated','SELECT'),
('COLUMN','public.invitations.id','authenticated','SELECT'),
('COLUMN','public.invitations.invited_by','authenticated','SELECT'),
('COLUMN','public.invitations.organization_id','authenticated','SELECT'),
('COLUMN','public.invitations.property_ids','authenticated','SELECT'),
('COLUMN','public.invitations.role_id','authenticated','SELECT'),
('COLUMN','public.memberships.all_properties','authenticated','UPDATE'),
('COLUMN','public.memberships.role_id','authenticated','UPDATE'),
('COLUMN','public.memberships.status','authenticated','UPDATE'),
('COLUMN','public.organizations.contact_email','authenticated','UPDATE'),
('COLUMN','public.organizations.contact_name','authenticated','UPDATE'),
('COLUMN','public.organizations.default_locale','authenticated','UPDATE'),
('COLUMN','public.organizations.name','authenticated','UPDATE'),
('COLUMN','public.payment_accounts.created_at','authenticated','SELECT'),
('COLUMN','public.payment_accounts.expires_at','authenticated','SELECT'),
('COLUMN','public.payment_accounts.id','authenticated','SELECT'),
('COLUMN','public.payment_accounts.live_mode','authenticated','SELECT'),
('COLUMN','public.payment_accounts.organization_id','authenticated','SELECT'),
('COLUMN','public.payment_accounts.provider','authenticated','SELECT'),
('COLUMN','public.payment_accounts.provider_user_id','authenticated','SELECT'),
('COLUMN','public.payment_accounts.updated_at','authenticated','SELECT'),
('COLUMN','public.profiles.full_name','authenticated','INSERT'),
('COLUMN','public.profiles.full_name','authenticated','UPDATE'),
('COLUMN','public.profiles.user_id','authenticated','INSERT'),
('COLUMN','public.properties.archived_at','authenticated','UPDATE'),
('COLUMN','public.properties.currency','authenticated','INSERT'),
('COLUMN','public.properties.currency','authenticated','UPDATE'),
('COLUMN','public.properties.default_locale','authenticated','INSERT'),
('COLUMN','public.properties.default_locale','authenticated','UPDATE'),
('COLUMN','public.properties.deposit_percent','authenticated','UPDATE'),
('COLUMN','public.properties.name','authenticated','INSERT'),
('COLUMN','public.properties.name','authenticated','UPDATE'),
('COLUMN','public.properties.organization_id','authenticated','INSERT'),
('COLUMN','public.properties.slug','authenticated','INSERT'),
('COLUMN','public.properties.slug','authenticated','UPDATE'),
('COLUMN','public.properties.status','authenticated','INSERT'),
('COLUMN','public.properties.status','authenticated','UPDATE'),
('COLUMN','public.properties.timezone','authenticated','INSERT'),
('COLUMN','public.properties.timezone','authenticated','UPDATE'),
('COLUMN','public.property_access.membership_id','authenticated','INSERT'),
('COLUMN','public.property_access.organization_id','authenticated','INSERT'),
('COLUMN','public.property_access.property_id','authenticated','INSERT'),
('COLUMN','public.property_sites.content','authenticated','INSERT'),
('COLUMN','public.property_sites.content','authenticated','UPDATE'),
('COLUMN','public.property_sites.organization_id','authenticated','INSERT'),
('COLUMN','public.property_sites.property_id','authenticated','INSERT'),
('COLUMN','public.property_sites.published','authenticated','INSERT'),
('COLUMN','public.property_sites.published','authenticated','UPDATE'),
('COLUMN','public.property_sites.subdomain','authenticated','INSERT'),
('COLUMN','public.property_sites.subdomain','authenticated','UPDATE'),
('COLUMN','public.property_sites.template','authenticated','INSERT'),
('COLUMN','public.property_sites.template','authenticated','UPDATE'),
('COLUMN','public.rates.min_nights','authenticated','INSERT'),
('COLUMN','public.rates.min_nights','authenticated','UPDATE'),
('COLUMN','public.rates.name','authenticated','INSERT'),
('COLUMN','public.rates.name','authenticated','UPDATE'),
('COLUMN','public.rates.organization_id','authenticated','INSERT'),
('COLUMN','public.rates.period','authenticated','INSERT'),
('COLUMN','public.rates.period','authenticated','UPDATE'),
('COLUMN','public.rates.price_minor','authenticated','INSERT'),
('COLUMN','public.rates.price_minor','authenticated','UPDATE'),
('COLUMN','public.rates.property_id','authenticated','INSERT'),
('COLUMN','public.rates.unit_type_id','authenticated','INSERT'),
('COLUMN','public.roles.key','authenticated','INSERT'),
('COLUMN','public.roles.name','authenticated','INSERT'),
('COLUMN','public.roles.name','authenticated','UPDATE'),
('COLUMN','public.roles.organization_id','authenticated','INSERT'),
('COLUMN','public.subscriptions.current_period_end','authenticated','UPDATE'),
('COLUMN','public.subscriptions.current_period_start','authenticated','UPDATE'),
('COLUMN','public.subscriptions.grace_until','authenticated','UPDATE'),
('COLUMN','public.subscriptions.notes','authenticated','UPDATE'),
('COLUMN','public.subscriptions.plan_id','authenticated','UPDATE'),
('COLUMN','public.subscriptions.status','authenticated','UPDATE'),
('COLUMN','public.unit_types.amenities','authenticated','INSERT'),
('COLUMN','public.unit_types.amenities','authenticated','UPDATE'),
('COLUMN','public.unit_types.archived_at','authenticated','UPDATE'),
('COLUMN','public.unit_types.bedrooms','authenticated','INSERT'),
('COLUMN','public.unit_types.bedrooms','authenticated','UPDATE'),
('COLUMN','public.unit_types.description','authenticated','INSERT'),
('COLUMN','public.unit_types.description','authenticated','UPDATE'),
('COLUMN','public.unit_types.kind','authenticated','INSERT'),
('COLUMN','public.unit_types.max_guests','authenticated','INSERT'),
('COLUMN','public.unit_types.max_guests','authenticated','UPDATE'),
('COLUMN','public.unit_types.name','authenticated','INSERT'),
('COLUMN','public.unit_types.name','authenticated','UPDATE'),
('COLUMN','public.unit_types.organization_id','authenticated','INSERT'),
('COLUMN','public.unit_types.property_id','authenticated','INSERT'),
('COLUMN','public.unit_types.sort_order','authenticated','INSERT'),
('COLUMN','public.unit_types.sort_order','authenticated','UPDATE'),
('COLUMN','public.unit_types.status','authenticated','UPDATE'),
('COLUMN','public.units.archived_at','authenticated','UPDATE'),
('COLUMN','public.units.name','authenticated','INSERT'),
('COLUMN','public.units.name','authenticated','UPDATE'),
('COLUMN','public.units.organization_id','authenticated','INSERT'),
('COLUMN','public.units.property_id','authenticated','INSERT'),
('COLUMN','public.units.sort_order','authenticated','INSERT'),
('COLUMN','public.units.sort_order','authenticated','UPDATE'),
('COLUMN','public.units.status','authenticated','UPDATE'),
('COLUMN','public.units.unit_type_id','authenticated','INSERT'),
('FUNCTION','private.amount_due_now(p_org uuid, p_property uuid, p_total bigint)','authenticated','EXECUTE'),
('FUNCTION','private.audit_row_change()','authenticated','EXECUTE'),
('FUNCTION','private.booking_paid(p_booking_id uuid)','authenticated','EXECUTE'),
('FUNCTION','private.can_access_property(pid uuid)','authenticated','EXECUTE'),
('FUNCTION','private.check_stay_dates(check_in date, check_out date)','authenticated','EXECUTE'),
('FUNCTION','private.current_membership_id()','authenticated','EXECUTE'),
('FUNCTION','private.current_org_id()','authenticated','EXECUTE'),
('FUNCTION','private.current_plan_id()','authenticated','EXECUTE'),
('FUNCTION','private.enforce_property_limit()','authenticated','EXECUTE'),
('FUNCTION','private.enforce_unit_limit()','authenticated','EXECUTE'),
('FUNCTION','private.enforce_user_limit()','authenticated','EXECUTE'),
('FUNCTION','private.guard_audit_log()','authenticated','EXECUTE'),
('FUNCTION','private.guard_last_owner()','authenticated','EXECUTE'),
('FUNCTION','private.guard_membership()','authenticated','EXECUTE'),
('FUNCTION','private.guard_platform_owner()','authenticated','EXECUTE'),
('FUNCTION','private.guard_system_role()','authenticated','EXECUTE'),
('FUNCTION','private.guard_unit_archive()','authenticated','EXECUTE'),
('FUNCTION','private.guard_unit_type()','authenticated','EXECUTE'),
('FUNCTION','private.has_permission(p text)','authenticated','EXECUTE'),
('FUNCTION','private.hash_token(token text)','authenticated','EXECUTE'),
('FUNCTION','private.is_org_owner()','authenticated','EXECUTE'),
('FUNCTION','private.is_platform_owner()','authenticated','EXECUTE'),
('FUNCTION','private.membership_manageable(mid uuid)','authenticated','EXECUTE'),
('FUNCTION','private.new_booking_code()','authenticated','EXECUTE'),
('FUNCTION','private.new_token()','authenticated','EXECUTE'),
('FUNCTION','private.org_is_writable()','authenticated','EXECUTE'),
('FUNCTION','private.payments_are_immutable()','authenticated','EXECUTE'),
('FUNCTION','private.plan_limit(org uuid, feature_key text)','authenticated','EXECUTE'),
('FUNCTION','private.property_in_scope(pid uuid)','authenticated','EXECUTE'),
('FUNCTION','private.published_site(p_subdomain text)','authenticated','EXECUTE'),
('FUNCTION','private.rate_set_currency()','authenticated','EXECUTE'),
('FUNCTION','private.recent_mfa(max_age interval)','authenticated','EXECUTE'),
('FUNCTION','private.release_expired_holds(p_org uuid)','authenticated','EXECUTE'),
('FUNCTION','private.require_platform_owner(step_up boolean)','authenticated','EXECUTE'),
('FUNCTION','private.role_assignable(rid uuid)','authenticated','EXECUTE'),
('FUNCTION','private.seed_system_roles(org uuid)','authenticated','EXECUTE'),
('FUNCTION','private.set_updated_at()','authenticated','EXECUTE'),
('FUNCTION','private.shares_org_with(uid uuid)','authenticated','EXECUTE'),
('FUNCTION','private.site_media_org(object_name text)','anon','EXECUTE'),
('FUNCTION','private.site_media_org(object_name text)','authenticated','EXECUTE'),
('FUNCTION','private.site_media_org(object_name text)','PUBLIC','EXECUTE'),
('FUNCTION','private.stay_quote(p_unit_type_id uuid, p_check_in date, p_check_out date)','authenticated','EXECUTE'),
('FUNCTION','private.sync_profile()','authenticated','EXECUTE'),
('FUNCTION','private.unit_type_is_individual(tid uuid)','authenticated','EXECUTE'),
('FUNCTION','private.units_set_slot()','authenticated','EXECUTE'),
('FUNCTION','public.accept_invitation(p_token text)','authenticated','EXECUTE'),
('FUNCTION','public.account_create_booking(p_subdomain text, p_unit_type_id uuid, p_check_in date, p_check_out date, p_guests integer, p_method text)','authenticated','EXECUTE'),
('FUNCTION','public.attach_payment_link(p_link_id uuid, p_order_id text, p_checkout_url text)','authenticated','EXECUTE'),
('FUNCTION','public.cancel_booking(p_id uuid, p_reason text)','authenticated','EXECUTE'),
('FUNCTION','public.confirm_transfer_payment(p_booking_id uuid, p_amount_minor bigint, p_reference text)','authenticated','EXECUTE'),
('FUNCTION','public.connect_payment_account(p_provider_user_id text, p_access_enc text, p_refresh_enc text, p_expires_at timestamp with time zone, p_live_mode boolean)','authenticated','EXECUTE'),
('FUNCTION','public.create_availability_block(p_unit_id uuid, p_check_in date, p_check_out date, p_reason text)','authenticated','EXECUTE'),
('FUNCTION','public.create_booking(p_unit_type_id uuid, p_check_in date, p_check_out date, p_guests integer, p_guest_name text, p_guest_phone text, p_guest_email text, p_notes text, p_unit_id uuid, p_total_minor bigint)','authenticated','EXECUTE'),
('FUNCTION','public.create_guest_account()','authenticated','EXECUTE'),
('FUNCTION','public.create_invitation(p_email text, p_role_id uuid, p_all_properties boolean, p_property_ids uuid[])','authenticated','EXECUTE'),
('FUNCTION','public.create_pooled_block(p_unit_type_id uuid, p_check_in date, p_check_out date, p_quantity integer, p_reason text)','authenticated','EXECUTE'),
('FUNCTION','public.discard_payment_link(p_link_id uuid)','authenticated','EXECUTE'),
('FUNCTION','public.disconnect_payment_account()','authenticated','EXECUTE'),
('FUNCTION','public.get_payment_account_secrets()','authenticated','EXECUTE'),
('FUNCTION','public.my_guest_booking(p_booking_id uuid)','authenticated','EXECUTE'),
('FUNCTION','public.my_guest_bookings()','authenticated','EXECUTE'),
('FUNCTION','public.my_permissions()','authenticated','EXECUTE'),
('FUNCTION','public.payment_account_connected()','authenticated','EXECUTE'),
('FUNCTION','public.platform_create_organization(p_name text, p_slug text, p_plan_code text, p_contact_name text, p_contact_email text)','authenticated','EXECUTE'),
('FUNCTION','public.platform_dashboard()','authenticated','EXECUTE'),
('FUNCTION','public.platform_invite_organization_owner(p_organization_id uuid, p_email text)','authenticated','EXECUTE'),
('FUNCTION','public.platform_organization_payments(p_organization_id uuid)','authenticated','EXECUTE'),
('FUNCTION','public.platform_organization_usage(p_organization_id uuid)','authenticated','EXECUTE'),
('FUNCTION','public.platform_organizations_overview()','authenticated','EXECUTE'),
('FUNCTION','public.platform_record_payment(p_organization_id uuid, p_amount_minor bigint, p_paid_at date, p_method text)','authenticated','EXECUTE'),
('FUNCTION','public.platform_reverse_payment(p_payment_id uuid)','authenticated','EXECUTE'),
('FUNCTION','public.platform_save_notes(p_organization_id uuid, p_notes text)','authenticated','EXECUTE'),
('FUNCTION','public.platform_set_organization_status(p_organization_id uuid, p_status text)','authenticated','EXECUTE'),
('FUNCTION','public.prepare_payment_link(p_booking_id uuid, p_amount_minor bigint)','authenticated','EXECUTE'),
('FUNCTION','public.quote_stay(p_unit_type_id uuid, p_check_in date, p_check_out date)','authenticated','EXECUTE'),
('FUNCTION','public.record_payment(p_booking_id uuid, p_amount_minor bigint, p_method text, p_reference text)','authenticated','EXECUTE'),
('FUNCTION','public.release_availability_block(p_id uuid)','authenticated','EXECUTE'),
('FUNCTION','public.reverse_payment(p_payment_id uuid, p_reference text)','authenticated','EXECUTE'),
('FUNCTION','public.rotate_payment_account_tokens(p_access_enc text, p_refresh_enc text, p_expires_at timestamp with time zone)','authenticated','EXECUTE'),
('FUNCTION','public.save_payment_settings(p_accept_mercadopago boolean, p_accept_transfer boolean, p_alias text, p_whatsapp text, p_charge_mode text, p_transfer_hold_hours integer)','authenticated','EXECUTE'),
('FUNCTION','public.set_booking_status(p_id uuid, p_status text)','authenticated','EXECUTE'),
('FUNCTION','public.set_pooled_quota(p_unit_type_id uuid, p_quota integer)','authenticated','EXECUTE'),
('FUNCTION','public.site_booking_lookup(p_subdomain text, p_code text, p_phone_last4 text)','anon','EXECUTE'),
('FUNCTION','public.site_booking_lookup(p_subdomain text, p_code text, p_phone_last4 text)','authenticated','EXECUTE'),
('FUNCTION','public.site_content(p_subdomain text)','anon','EXECUTE'),
('FUNCTION','public.site_content(p_subdomain text)','authenticated','EXECUTE'),
('FUNCTION','public.site_media_quota()','authenticated','EXECUTE'),
('FUNCTION','public.site_quote(p_subdomain text, p_unit_type_id uuid, p_check_in date, p_check_out date)','anon','EXECUTE'),
('FUNCTION','public.site_quote(p_subdomain text, p_unit_type_id uuid, p_check_in date, p_check_out date)','authenticated','EXECUTE'),
('SCHEMA','private','authenticated','USAGE'),
('SCHEMA','public','anon','USAGE'),
('SCHEMA','public','authenticated','USAGE'),
('SCHEMA','public','PUBLIC','USAGE'),
('TABLE','public.audit_log','authenticated','SELECT'),
('TABLE','public.booking_nights','authenticated','SELECT'),
('TABLE','public.bookings','authenticated','SELECT'),
('TABLE','public.guest_accounts','authenticated','SELECT'),
('TABLE','public.guests','authenticated','SELECT'),
('TABLE','public.invitations','authenticated','DELETE'),
('TABLE','public.membership_permissions','authenticated','DELETE'),
('TABLE','public.membership_permissions','authenticated','INSERT'),
('TABLE','public.membership_permissions','authenticated','SELECT'),
('TABLE','public.memberships','authenticated','DELETE'),
('TABLE','public.memberships','authenticated','SELECT'),
('TABLE','public.organizations','authenticated','SELECT'),
('TABLE','public.payment_links','authenticated','SELECT'),
('TABLE','public.payment_settings','authenticated','SELECT'),
('TABLE','public.payments','authenticated','SELECT'),
('TABLE','public.permissions','authenticated','SELECT'),
('TABLE','public.plan_features','authenticated','DELETE'),
('TABLE','public.plan_features','authenticated','INSERT'),
('TABLE','public.plan_features','authenticated','SELECT'),
('TABLE','public.plan_features','authenticated','UPDATE'),
('TABLE','public.plans','authenticated','DELETE'),
('TABLE','public.plans','authenticated','INSERT'),
('TABLE','public.plans','authenticated','SELECT'),
('TABLE','public.plans','authenticated','UPDATE'),
('TABLE','public.platform_organization_notes','authenticated','SELECT'),
('TABLE','public.platform_owner','authenticated','SELECT'),
('TABLE','public.profiles','authenticated','SELECT'),
('TABLE','public.properties','authenticated','SELECT'),
('TABLE','public.property_access','authenticated','DELETE'),
('TABLE','public.property_access','authenticated','SELECT'),
('TABLE','public.property_sites','authenticated','SELECT'),
('TABLE','public.rates','authenticated','DELETE'),
('TABLE','public.rates','authenticated','SELECT'),
('TABLE','public.role_permissions','authenticated','DELETE'),
('TABLE','public.role_permissions','authenticated','INSERT'),
('TABLE','public.role_permissions','authenticated','SELECT'),
('TABLE','public.roles','authenticated','DELETE'),
('TABLE','public.roles','authenticated','SELECT'),
('TABLE','public.subscription_payments','authenticated','INSERT'),
('TABLE','public.subscription_payments','authenticated','SELECT'),
('TABLE','public.subscriptions','authenticated','SELECT'),
('TABLE','public.unit_occupancy','authenticated','SELECT'),
('TABLE','public.unit_types','authenticated','SELECT'),
('TABLE','public.units','authenticated','SELECT');

select pg_temp.is('scenario: ' || :'scenario' || ' is one of complete, until_m3a, nodefaults', :'scenario_ok', 't');

-- ============================================================== snapshot and catalog checks
select pg_temp.is('P15: effective privileges of anon, authenticated and PUBLIC match the design (31 tables, columns, functions, sequences, schemas)',
  (select coalesce(string_agg(d, '; '), 'no differences') from (
     select * from (
       select '+ ' || kind || ' ' || obj || ' ' || role || ' ' || priv as d from (select * from pg_temp.effective() except select * from t_expected) a
       union all
       select '- ' || kind || ' ' || obj || ' ' || role || ' ' || priv from (select * from t_expected except select * from pg_temp.effective()) b
     ) u order by d limit 6) z), 'no differences');
select pg_temp.is('P1: anon and PUBLIC hold no table, column or sequence privilege (any table in public)',
  (select count(*)::text from pg_temp.effective() where role in ('anon', 'PUBLIC') and kind in ('TABLE', 'COLUMN', 'SEQUENCE')), '0');
select pg_temp.is('P2: authenticated table and column privileges equal the design, in both directions',
  (select count(*)::text from (
     (select kind, obj, priv from pg_temp.effective() where role = 'authenticated' and kind in ('TABLE', 'COLUMN')
      except select kind, obj, priv from t_expected where role = 'authenticated' and kind in ('TABLE', 'COLUMN'))
     union all
     (select kind, obj, priv from t_expected where role = 'authenticated' and kind in ('TABLE', 'COLUMN')
      except select kind, obj, priv from pg_temp.effective() where role = 'authenticated' and kind in ('TABLE', 'COLUMN'))) d), '0');
select pg_temp.is('P3a: authenticated can update exactly three columns of guests',
  (select string_agg(attname, ',' order by attname) from pg_attribute
    where attrelid = 'public.guests'::regclass and attnum > 0 and not attisdropped
      and has_column_privilege('authenticated', 'public.guests', attname, 'UPDATE')), 'email,full_name,phone');
select pg_temp.is('P3b: authenticated cannot update guests.guest_account_id or any other protected column (kind, organization_id, unit_type_id...)',
  (has_column_privilege('authenticated', 'public.guests', 'guest_account_id', 'UPDATE')
   or has_column_privilege('authenticated', 'public.unit_types', 'kind', 'UPDATE')
   or has_column_privilege('authenticated', 'public.rates', 'organization_id', 'UPDATE')
   or has_column_privilege('authenticated', 'public.units', 'unit_type_id', 'UPDATE'))::text, 'false');
select pg_temp.is('P13: anon can execute exactly the three public site functions in public',
  (select string_agg(proname, ',' order by proname) from pg_proc where pronamespace = 'public'::regnamespace
    and has_function_privilege('anon', oid, 'EXECUTE')), 'site_booking_lookup,site_content,site_quote');
select pg_temp.is('P16: private.site_media_org(text) stays executable by authenticated (the Storage policies run it as the signed-in user)',
  has_function_privilege('authenticated', 'private.site_media_org(text)', 'execute')::text, 'true');
select pg_temp.is('P14a: service-only functions are not executable by anon, authenticated or PUBLIC',
  (select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('checkout_prepare','checkout_attach','checkout_discard','checkout_release','checkout_rotate_tokens',
                      'record_provider_payment','record_provider_refund','cancel_provider_link','begin_webhook_event',
                      'finish_webhook_event','expire_held_bookings','site_create_booking')
    and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE')
         or has_function_privilege('zz_public_probe', p.oid, 'EXECUTE'))), '0');
select pg_temp.is('P14b: the eleven service-only functions stay executable by service_role (explicit grants in the migrations)',
  (select count(*)::text from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname in ('checkout_prepare','checkout_attach','checkout_discard','checkout_release','checkout_rotate_tokens',
                      'record_provider_payment','record_provider_refund','cancel_provider_link','begin_webhook_event',
                      'finish_webhook_event','expire_held_bookings') and has_function_privilege('service_role', p.oid, 'EXECUTE')), '11');

-- ============================================================== behaviour checks
select pg_temp.fails('P4: anon cannot read ' || t, pg_temp.as_anon('select count(*)::text from public.' || t), 'permission denied')
  from unnest(array['booking_nights','bookings','guests','payments','platform_organization_notes','rates','unit_occupancy','unit_types','units']) t;
select pg_temp.fails('P5: authenticated cannot insert directly into ' || t,
  pg_temp.as_user_cmd(pg_temp.ctx('uA'), 'insert into public.' || t || ' default values'), 'permission denied')
  from unnest(array['booking_nights','bookings','guests','payments','platform_organization_notes','unit_occupancy']) t;
select pg_temp.fails('P5: authenticated cannot delete from ' || t,
  pg_temp.as_user_cmd(pg_temp.ctx('uA'), 'delete from public.' || t || ' where false'), 'permission denied')
  from unnest(array['booking_nights','bookings','guests','payments','platform_organization_notes','unit_occupancy','unit_types','units']) t;
select pg_temp.fails('P5: authenticated cannot update ' || x.t || '.' || x.c,
  pg_temp.as_user_cmd(pg_temp.ctx('uA'), format('update public.%I set %I = %I where false', x.t, x.c, x.c)), 'permission denied')
  from (values ('bookings','status'),('booking_nights','price_minor'),('payments','amount_minor'),('unit_occupancy','stay'),
               ('platform_organization_notes','notes'),('guests','guest_account_id'),('guests','organization_id'),
               ('rates','organization_id'),('unit_types','kind'),('units','unit_type_id')) x(t, c);
select pg_temp.fails('P6: authenticated cannot truncate ' || t, pg_temp.as_user_cmd(pg_temp.ctx('uA'), 'truncate public.' || t), 'permission denied')
  from unnest(array['booking_nights','bookings','guests','payments','platform_organization_notes','rates','unit_occupancy','unit_types','units']) t;
select pg_temp.fails('P6: anon cannot truncate ' || t, pg_temp.as_anon_cmd('truncate public.' || t), 'permission denied')
  from unnest(array['bookings','guests','payments','unit_occupancy']) t;
select pg_temp.fails('P5: anon cannot update guests', pg_temp.as_anon_cmd('update public.guests set full_name = full_name where false'), 'permission denied');

-- ============================================================== what the panel really does (substitute for the browser tests)
select pg_temp.is('app: update a unit type with the six columns the screen sends',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$with u as (update public.unit_types set name = 'Cabana', description = null, max_guests = 4, bedrooms = 1, amenities = '{}', status = 'active' where id = %L returning 1) select count(*)::text from u$q$, pg_temp.ctx('tA'))), '1');
select pg_temp.is('app: archive a unit (archived_at only)',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$with u as (update public.units set archived_at = now() where unit_type_id = %L and name = 'Cabana 2' returning 1) select count(*)::text from u$q$, pg_temp.ctx('tA'))), '1');
select pg_temp.succeeds('app: insert a season rate and return it',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, period, price_minor, min_nights)
    values (%L, %L, %L, 'Alta', '[2027-01-01,2027-02-01)', 15000, 2) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.is('app: update the base rate (price_minor, min_nights)',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$with u as (update public.rates set price_minor = 11000, min_nights = 2 where unit_type_id = %L and period is null returning 1) select count(*)::text from u$q$, pg_temp.ctx('tA'))), '1');
select pg_temp.is('app: delete the season rate',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$with d as (delete from public.rates where unit_type_id = %L and period is not null returning 1) select count(*)::text from d$q$, pg_temp.ctx('tA'))), '1');
select pg_temp.succeeds('app: read bookings with their guest (the embedded select)',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select count(*)::text from public.bookings b join public.guests g on g.id = b.guest_id$q$));
select pg_temp.succeeds('app: read payments, nights, occupancy',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select (select count(*) from public.payments) + (select count(*) from public.booking_nights) + (select count(*) from public.unit_occupancy)$q$));
select pg_temp.succeeds('app: the platform owner reads the private notes',
  pg_temp.as_user(pg_temp.ctx('uP'), $q$select count(*)::text from public.platform_organization_notes$q$, 'aal2', 0));

-- ============================================================== guests.guest_account_id trigger scenarios
-- Probe trigger: records current_user each time guest_account_id changes. Named aa_ so it fires BEFORE the guard.
create function private.zz_probe_user() returns trigger language plpgsql set search_path = '' as $$
begin
  -- In 'raise' mode the observation travels inside the error (a GUC set before an error is rolled back with it).
  if coalesce(current_setting('lab.mode', true), '') = 'raise' then
    raise exception 'lab_probe current_user=% session_user=%', current_user, session_user;
  end if;
  perform set_config('lab.seen', coalesce(current_setting('lab.seen', true), '') || tg_op || ':' || current_user || ';', true);
  return new;
end $$;
create trigger aa_probe_user before update of guest_account_id on public.guests
  for each row execute function private.zz_probe_user();

-- S3: legitimate link, through account_create_booking (SECURITY DEFINER)
select set_config('lab.seen', '', true);
select pg_temp.put('bAna', pg_temp.as_user(pg_temp.ctx('gAna'), format(
  $q$select (public.account_create_booking('cabanas-cuentas', %L, current_date + 30, current_date + 32, 2, 'transfer') ->> 'booking_id')$q$, pg_temp.ctx('tA'))));
select current_setting('lab.seen', true) as s3_seen \gset
select g.id::text as ana_guest from public.guests g join public.bookings b on b.guest_id = g.id where b.id = pg_temp.ctx('bAna')::uuid \gset
select pg_temp.is('P9a: account_create_booking links the guest row to Ana (SECURITY DEFINER path is allowed)',
  (select guest_account_id::text from public.guests where id = :'ana_guest'), pg_temp.ctx('gAna'));
select pg_temp.is('P9b: current_user inside the trigger during account_create_booking is the function owner, not the caller',
  (:'s3_seen' like '%UPDATE:postgres;%')::text, 'true');

-- S1: direct update by authenticated, no artificial grants (owner of organization A, who has guests.manage)
select set_config('lab.seen', '', true);
select pg_temp.as_user(pg_temp.ctx('uA'), format(
  $q$with u as (update public.guests set guest_account_id = %L where id = %L returning 1) select count(*)::text from u$q$, pg_temp.ctx('gBeto'), :'ana_guest')) as s1_result \gset
select current_setting('lab.seen', true) as s1_seen \gset
select pg_temp.fails('P7a: authenticated cannot change guests.guest_account_id directly (column privilege)', :'s1_result', 'permission denied');
select pg_temp.is('P7b: the link is unchanged after the attempt',
  (select guest_account_id::text from public.guests where id = :'ana_guest'), pg_temp.ctx('gAna'));

-- S2: the same attempt with a FULL table-level UPDATE grant given artificially (rolled back with a savepoint)
savepoint s2;
grant update on public.guests to authenticated;
select set_config('lab.seen', '', true);
select pg_temp.as_user(pg_temp.ctx('uA'), format(
  $q$with u as (update public.guests set guest_account_id = %L where id = %L returning 1) select count(*)::text from u$q$, pg_temp.ctx('gBeto'), :'ana_guest')) as s2_result \gset
select (select guest_account_id::text from public.guests where id = :'ana_guest') as s2_link \gset
select set_config('lab.mode', 'raise', true);
select pg_temp.as_user(pg_temp.ctx('uA'), format(
  $q$with u as (update public.guests set guest_account_id = %L where id = %L returning 1) select count(*)::text from u$q$, pg_temp.ctx('gBeto'), :'ana_guest')) as s2b_result \gset
select set_config('lab.mode', '', true);
rollback to savepoint s2;
select pg_temp.fails('P8a: with a full table grant the trigger still refuses the change', :'s2_result', 'guest_account_link_is_managed_by_the_system');
select pg_temp.is('P8b: current_user inside the trigger for a direct API update is authenticated', (:'s2b_result' like '%current_user=authenticated%')::text, 'true');
select pg_temp.is('P8c: the link is still Ana''s after the blocked change', :'s2_link', pg_temp.ctx('gAna'));

-- S4: deleting an Auth user (done by a Supabase-Auth-like role) cascades to guest_accounts and fires ON DELETE SET NULL
select pg_temp.put('bBeto', pg_temp.as_user(pg_temp.ctx('gBeto'), format(
  $q$select (public.account_create_booking('hotel-cuentas', %L, current_date + 30, current_date + 31, 1, 'transfer') ->> 'booking_id')$q$, pg_temp.ctx('tB'))));
select g.id::text as beto_guest from public.guests g join public.bookings b on b.guest_id = g.id where b.id = pg_temp.ctx('bBeto')::uuid \gset
select pg_temp.ctx('gBeto') as beto_uid \gset
select pg_temp.is('P10a: Beto''s guest row is linked before the deletion', (select guest_account_id::text from public.guests where id = :'beto_guest'), :'beto_uid');
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'zz_auth_admin') then create role zz_auth_admin nologin; end if;
end $$;
grant usage on schema auth to zz_auth_admin;
grant select, delete on auth.users to zz_auth_admin;
select set_config('lab.seen', '', true);
set local session authorization zz_auth_admin;
select format($d$do $x$ begin delete from auth.users where id = %L; perform set_config('lab.s4', 'ok', true);
  exception when others then perform set_config('lab.s4', 'ERROR: ' || sqlerrm, true); end $x$$d$, :'beto_uid') \gexec
select current_user as s4_who \gset
reset session authorization;
select current_setting('lab.s4', true) as s4_result, current_setting('lab.seen', true) as s4_seen \gset
select pg_temp.is('P10b: deleting the Auth user succeeds (cascade + SET NULL are not blocked by the guard)', :'s4_result', 'ok');
select pg_temp.is('P10c: the guest_accounts row is gone', (select count(*)::text from public.guest_accounts where user_id = :'beto_uid'), '0');
select pg_temp.is('P10d: the per-organization guest row survives with guest_account_id NULL',
  (select coalesce(guest_account_id::text, 'NULL') from public.guests where id = :'beto_guest'), 'NULL');
select pg_temp.is('P10e: current_user inside the trigger during the referential action is the table owner, not the deleting role',
  (:'s4_seen' like '%UPDATE:postgres;%')::text, 'true');
drop trigger aa_probe_user on public.guests;

-- ============================================================== future objects (what M2 is for)
create table public.zz_p11 (id int);
create sequence public.zz_p11s;
create function public.zz_p12() returns int language sql as 'select 1';
create function private.zz_p12() returns int language sql as 'select 1';
create function extensions.zz_p12x() returns int language sql as 'select 1';
select pg_temp.is('P11a: a table created now is closed to anon, authenticated and PUBLIC',
  (has_table_privilege('anon', 'public.zz_p11', 'select,insert,update,delete,truncate,references,trigger')
   or has_table_privilege('authenticated', 'public.zz_p11', 'select,insert,update,delete,truncate,references,trigger')
   or has_table_privilege('zz_public_probe', 'public.zz_p11', 'select,insert,update,delete,truncate,references,trigger'))::text, 'false');
-- until_m3a: Supabase's default for service_role is still there (M2b is not applied yet); complete and nodefaults: closed.
select pg_temp.is('P11b: service_role on a new table (' || :'scenario' || '): ' ||
    case when :'is_until_m3a'::boolean then 'keeps the Supabase default until M2b' else 'closed by default' end,
  has_table_privilege('service_role', 'public.zz_p11', 'select')::text, case when :'is_until_m3a'::boolean then 'true' else 'false' end);
-- A new sequence (decision D13): closed to anon, authenticated and PUBLIC in every scenario; service_role as for tables.
select pg_temp.is('P11c: a sequence created now is closed to anon, authenticated and PUBLIC',
  (has_sequence_privilege('anon', 'public.zz_p11s', 'usage,select,update') or has_sequence_privilege('authenticated', 'public.zz_p11s', 'usage,select,update')
   or has_sequence_privilege('zz_public_probe', 'public.zz_p11s', 'usage,select,update'))::text, 'false');
select pg_temp.is('P11d: service_role on a new sequence (' || :'scenario' || '): ' ||
    case when :'is_until_m3a'::boolean then 'keeps the Supabase default until M2b' else 'closed by default' end,
  has_sequence_privilege('service_role', 'public.zz_p11s', 'usage')::text, case when :'is_until_m3a'::boolean then 'true' else 'false' end);
select pg_temp.is('P12a: a function created now in public is closed to anon, authenticated and PUBLIC',
  (has_function_privilege('anon', 'public.zz_p12()', 'execute') or has_function_privilege('authenticated', 'public.zz_p12()', 'execute')
   or has_function_privilege('zz_public_probe', 'public.zz_p12()', 'execute'))::text, 'false');
select pg_temp.is('P12b: a function created now in private is closed to anon, authenticated and PUBLIC',
  (has_function_privilege('anon', 'private.zz_p12()', 'execute') or has_function_privilege('authenticated', 'private.zz_p12()', 'execute')
   or has_function_privilege('zz_public_probe', 'private.zz_p12()', 'execute'))::text, 'false');
select pg_temp.is('P12c: service_role EXECUTE on a new function in public (' || :'scenario' || '): ' ||
    case when :'is_until_m3a'::boolean then 'keeps the Supabase default until M2b' else 'closed by default' end,
  has_function_privilege('service_role', 'public.zz_p12()', 'execute')::text, case when :'is_until_m3a'::boolean then 'true' else 'false' end);
select pg_temp.is('P12d: a function created now in the extensions schema stays reachable by authenticated (extensions installed later keep working)',
  has_function_privilege('authenticated', 'extensions.zz_p12x()', 'execute')::text, 'true');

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
  end if;
end $$;

rollback;
