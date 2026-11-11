-- Phase 1 database tests: tenant isolation, authorization, platform owner,
-- plan limits, invitations and audit.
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
  (gen_random_uuid(), 'owner-a@test.invalid',  now()),
  (gen_random_uuid(), 'recep-a@test.invalid',  now()),
  (gen_random_uuid(), 'admin-a@test.invalid',  now()),
  (gen_random_uuid(), 'owner-b@test.invalid',  now()),
  (gen_random_uuid(), 'platform@test.invalid', now()),
  (gen_random_uuid(), 'stranger@test.invalid', now()),
  (gen_random_uuid(), 'unconfirmed@test.invalid', null);

select pg_temp.put('uA',  (select id::text from auth.users where email = 'owner-a@test.invalid'));
select pg_temp.put('uA2', (select id::text from auth.users where email = 'recep-a@test.invalid'));
select pg_temp.put('uA3', (select id::text from auth.users where email = 'admin-a@test.invalid'));
select pg_temp.put('uB',  (select id::text from auth.users where email = 'owner-b@test.invalid'));
select pg_temp.put('uP',  (select id::text from auth.users where email = 'platform@test.invalid'));
select pg_temp.put('uS',  (select id::text from auth.users where email = 'stranger@test.invalid'));
select pg_temp.put('uU',  (select id::text from auth.users where email = 'unconfirmed@test.invalid'));

-- A real project may already have its owner; tests need their own.
delete from public.platform_owner;
insert into public.platform_owner (user_id) values (pg_temp.ctx('uP')::uuid);

-- ===================================================== platform owner gate

select pg_temp.fails('platform: second owner row is rejected by the database',
  pg_temp.as_admin(format('insert into public.platform_owner (user_id) values (%L) returning ''x''', pg_temp.ctx('uS'))));
select pg_temp.fails('platform: second owner row with singleton=false is rejected',
  pg_temp.as_admin(format('insert into public.platform_owner (singleton, user_id) values (false, %L) returning ''x''', pg_temp.ctx('uS'))));
select pg_temp.fails('platform: owner without MFA (aal1) cannot create organizations',
  pg_temp.as_user(pg_temp.ctx('uP'), $q$select public.platform_create_organization('X', 'org-x', 'starter')::text$q$, 'aal1'),
  'forbidden');
select pg_temp.fails('platform: a regular user cannot create organizations',
  pg_temp.as_user(pg_temp.ctx('uS'), $q$select public.platform_create_organization('X', 'org-x', 'starter')::text$q$, 'aal2', 0),
  'forbidden');
select pg_temp.fails('platform: anon cannot call platform functions',
  pg_temp.as_anon($q$select public.platform_create_organization('X', 'org-x', 'starter')::text$q$),
  'permission denied');

select pg_temp.put('orgA', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org A', 'org-a-test', 'starter', 'Ana', 'ANA@test.invalid')::text$q$, 'aal2', 0));
select pg_temp.put('orgB', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org B', 'org-b-test', 'professional')::text$q$, 'aal2', 0));
select pg_temp.succeeds('platform: owner with MFA creates organization A', pg_temp.ctx('orgA'));
select pg_temp.succeeds('platform: owner with MFA creates organization B', pg_temp.ctx('orgB'));
select pg_temp.is('platform: new organization gets its four system roles',
  (select count(*)::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and is_system), '4');
select pg_temp.is('platform: new organization gets a subscription on the chosen plan',
  (select p.code from public.subscriptions s join public.plans p on p.id = s.plan_id
    where s.organization_id = pg_temp.ctx('orgA')::uuid), 'starter');

select pg_temp.put('tokA', pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_invite_organization_owner(%L, %L)', pg_temp.ctx('orgA'), 'Owner-A@test.invalid'), 'aal2', 0));
select pg_temp.put('tokB', pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_invite_organization_owner(%L, %L)', pg_temp.ctx('orgB'), 'owner-b@test.invalid'), 'aal2', 0));
select pg_temp.succeeds('platform: owner invitation token issued', pg_temp.ctx('tokA'));
select pg_temp.is('invitations: raw token is never stored',
  (select count(*)::text from public.invitations where token_hash = pg_temp.ctx('tokA')), '0');

-- ============================================================ invitations

select pg_temp.fails('invitations: a different email cannot accept',
  pg_temp.as_user(pg_temp.ctx('uS'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokA'))),
  'invalid_invitation');
select pg_temp.fails('invitations: a made-up token is rejected',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.accept_invitation('not-a-token')::text$q$),
  'invalid_invitation');
select pg_temp.is('invitations: invited owner A accepts',
  pg_temp.as_user(pg_temp.ctx('uA'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokA'))),
  pg_temp.ctx('orgA'));
select pg_temp.fails('invitations: a used token cannot be reused',
  pg_temp.as_user(pg_temp.ctx('uA'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokA'))),
  'invalid_invitation');
select pg_temp.is('invitations: invited owner B accepts',
  pg_temp.as_user(pg_temp.ctx('uB'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokB'))),
  pg_temp.ctx('orgB'));

select pg_temp.put('roleRecepA', (select id::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and key = 'receptionist'));
select pg_temp.put('roleAdminA', (select id::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and key = 'admin'));
select pg_temp.put('roleOwnerA', (select id::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and key = 'owner'));
select pg_temp.put('roleStaffA', (select id::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and key = 'staff'));
select pg_temp.put('roleAdminB', (select id::text from public.roles where organization_id = pg_temp.ctx('orgB')::uuid and key = 'admin'));

select pg_temp.put('tokA2', pg_temp.as_user(pg_temp.ctx('uA'),
  format('select public.create_invitation(%L, %L)', 'recep-a@test.invalid', pg_temp.ctx('roleRecepA'))));
select pg_temp.put('tokA3', pg_temp.as_user(pg_temp.ctx('uA'),
  format('select public.create_invitation(%L, %L, true)', 'admin-a@test.invalid', pg_temp.ctx('roleAdminA'))));
select pg_temp.succeeds('invitations: owner A invites a receptionist', pg_temp.ctx('tokA2'));
select pg_temp.succeeds('invitations: owner A invites an administrator', pg_temp.ctx('tokA3'));
select pg_temp.fails('invitations: owner A cannot invite into a role of organization B',
  pg_temp.as_user(pg_temp.ctx('uA'), format('select public.create_invitation(%L, %L)', 'x@test.invalid', pg_temp.ctx('roleAdminB'))),
  'role_not_assignable');
select pg_temp.fails('plan limits: a 4th user on Starter (max_users = 3) is rejected at invitation',
  pg_temp.as_user(pg_temp.ctx('uA'), format('select public.create_invitation(%L, %L)', 'fourth@test.invalid', pg_temp.ctx('roleStaffA'))),
  'plan_limit_reached:max_users');
select pg_temp.fails('invitations: member cannot read token hashes',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select min(token_hash) from public.invitations'),
  'permission denied');
select pg_temp.is('invitations: receptionist accepts',
  pg_temp.as_user(pg_temp.ctx('uA2'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokA2'))),
  pg_temp.ctx('orgA'));
select pg_temp.is('invitations: administrator accepts',
  pg_temp.as_user(pg_temp.ctx('uA3'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokA3'))),
  pg_temp.ctx('orgA'));

select pg_temp.put('mA',  (select id::text from public.memberships where user_id = pg_temp.ctx('uA')::uuid));
select pg_temp.put('mA2', (select id::text from public.memberships where user_id = pg_temp.ctx('uA2')::uuid));
select pg_temp.put('mA3', (select id::text from public.memberships where user_id = pg_temp.ctx('uA3')::uuid));
select pg_temp.put('mB',  (select id::text from public.memberships where user_id = pg_temp.ctx('uB')::uuid));

select pg_temp.fails('membership: a user cannot belong to a second organization',
  pg_temp.as_admin(format('insert into public.memberships (organization_id, user_id, role_id) values (%L, %L, %L) returning ''x''',
                          pg_temp.ctx('orgB'), pg_temp.ctx('uA'), pg_temp.ctx('roleAdminB'))));
select pg_temp.fails('membership: the platform owner can never hold a membership',
  pg_temp.as_admin(format('insert into public.memberships (organization_id, user_id, role_id) values (%L, %L, %L) returning ''x''',
                          pg_temp.ctx('orgB'), pg_temp.ctx('uP'), pg_temp.ctx('roleAdminB'))),
  'platform_owner_cannot_hold_membership');

-- ============================================================= properties

select pg_temp.put('pA1', pg_temp.as_user(pg_temp.ctx('uA'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Cabanas A'', ''cabanas-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.put('pB1', pg_temp.as_user(pg_temp.ctx('uB'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Hotel B'', ''hotel-b'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.succeeds('properties: owner A creates a property', pg_temp.ctx('pA1'));
select pg_temp.succeeds('properties: owner B creates a property', pg_temp.ctx('pB1'));
select pg_temp.fails('plan limits: a 2nd property on Starter (max_properties = 1) is rejected',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.properties (organization_id, name, slug) values (%L, ''Second'', ''second-a'') returning id::text', pg_temp.ctx('orgA'))),
  'plan_limit_reached:max_properties');

-- ======================================================= tenant isolation

select pg_temp.is('rls: every table in public has row level security enabled',
  (select count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity), '0');

-- For every tenant table: A sees none of B's rows, a stranger sees nothing at all.
do $$
declare
  t text;
  leaked text;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'organization_id' and tb.table_type = 'BASE TABLE'
    order by 1
  loop
    leaked := pg_temp.as_user(pg_temp.ctx('uA'),
      format('select count(*)::text from public.%I where organization_id = %L', t, pg_temp.ctx('orgB')));
    perform pg_temp.is(format('isolation: member of A reads 0 rows of B in %s', t), leaked, '0');
    leaked := pg_temp.as_user(pg_temp.ctx('uS'), format('select count(*)::text from public.%I', t));
    perform pg_temp.is(format('isolation: user without organization reads 0 rows in %s', t), leaked, '0');
    leaked := pg_temp.as_anon(format('select count(*)::text from public.%I', t));
    perform pg_temp.fails(format('isolation: anon has no access to %s', t), leaked, 'permission denied');
  end loop;
end $$;

select pg_temp.is('isolation: member of A sees exactly one organization',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select count(*)::text from public.organizations'), '1');
select pg_temp.is('isolation: user without organization sees no organization',
  pg_temp.as_user(pg_temp.ctx('uS'), 'select count(*)::text from public.organizations'), '0');
select pg_temp.is('isolation: member of A cannot see profiles of B',
  pg_temp.as_user(pg_temp.ctx('uA'), format('select count(*)::text from public.profiles where user_id = %L', pg_temp.ctx('uB'))), '0');

select pg_temp.fails('isolation: A cannot insert a property into B',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.properties (organization_id, name, slug) values (%L, ''Hack'', ''hack-b'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.is('isolation: A cannot update a property of B',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('with x as (update public.properties set name = ''Hacked'' where id = %L returning 1) select count(*)::text from x', pg_temp.ctx('pB1'))), '0');
select pg_temp.fails('isolation: A cannot create a role inside B',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.roles (organization_id, key, name) values (%L, ''intruder'', ''Intruder'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.fails('isolation: A cannot add permissions to a role of B',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.role_permissions (organization_id, role_id, permission_key) values (%L, %L, ''bookings.view'') returning ''x''',
           pg_temp.ctx('orgB'), pg_temp.ctx('roleAdminB'))));
select pg_temp.is('isolation: A cannot change a membership of B',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('with x as (update public.memberships set status = ''disabled'' where id = %L returning 1) select count(*)::text from x', pg_temp.ctx('mB'))), '0');
select pg_temp.fails('isolation: A cannot grant its member access to a property of B',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.property_access (organization_id, membership_id, property_id) values (%L, %L, %L) returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('mA2'), pg_temp.ctx('pB1'))));

-- Composite foreign keys hold even when RLS is bypassed (programming errors).
select pg_temp.fails('integrity: property_access cannot mix organizations (composite FK)',
  pg_temp.as_admin(format('insert into public.property_access (organization_id, membership_id, property_id) values (%L, %L, %L) returning ''x''',
                          pg_temp.ctx('orgA'), pg_temp.ctx('mA2'), pg_temp.ctx('pB1'))),
  'foreign key');
select pg_temp.fails('integrity: a membership cannot use a role of another organization (composite FK)',
  pg_temp.as_admin(format('update public.memberships set role_id = %L where id = %L returning ''x''',
                          pg_temp.ctx('roleAdminB'), pg_temp.ctx('mA2'))),
  'foreign key');

-- ============================================================ permissions

select pg_temp.is('permissions: owner holds every permission',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select count(*)::text from public.my_permissions()'),
  (select count(*)::text from public.permissions));
select pg_temp.is('permissions: receptionist can create bookings',
  pg_temp.as_user(pg_temp.ctx('uA2'), $q$select private.has_permission('bookings.create')::text$q$), 'true');
select pg_temp.is('permissions: receptionist has no finance.view',
  pg_temp.as_user(pg_temp.ctx('uA2'), $q$select private.has_permission('finance.view')::text$q$), 'false');
select pg_temp.is('permissions: administrator cannot manage payment accounts',
  pg_temp.as_user(pg_temp.ctx('uA3'), $q$select private.has_permission('payment_accounts.manage')::text$q$), 'false');
select pg_temp.is('permissions: user without organization holds nothing',
  pg_temp.as_user(pg_temp.ctx('uS'), 'select count(*)::text from public.my_permissions()'), '0');

select pg_temp.fails('permissions: receptionist cannot invite users',
  pg_temp.as_user(pg_temp.ctx('uA2'), format('select public.create_invitation(%L, %L)', 'y@test.invalid', pg_temp.ctx('roleStaffA'))),
  'forbidden');
select pg_temp.fails('permissions: receptionist cannot create properties',
  pg_temp.as_user(pg_temp.ctx('uA2'),
    format('insert into public.properties (organization_id, name, slug) values (%L, ''Nope'', ''nope-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.is('permissions: receptionist cannot rename the organization',
  pg_temp.as_user(pg_temp.ctx('uA2'), 'with x as (update public.organizations set name = ''Renamed'' returning 1) select count(*)::text from x'), '0');
select pg_temp.is('permissions: receptionist cannot list invitations',
  pg_temp.as_user(pg_temp.ctx('uA2'), 'select count(*)::text from public.invitations'), '0');
select pg_temp.is('permissions: receptionist cannot read the audit log',
  pg_temp.as_user(pg_temp.ctx('uA2'), 'select count(*)::text from public.audit_log'), '0');
select pg_temp.is('permissions: receptionist cannot read the subscription',
  pg_temp.as_user(pg_temp.ctx('uA2'), 'select count(*)::text from public.subscriptions'), '0');
select pg_temp.fails('permissions: nobody can change organization status directly',
  pg_temp.as_user(pg_temp.ctx('uA'), 'update public.organizations set status = ''active'' returning ''x'''),
  'permission denied');

-- Property scoping
select pg_temp.is('property access: receptionist without access sees no property',
  pg_temp.as_user(pg_temp.ctx('uA2'), 'select count(*)::text from public.properties'), '0');
select pg_temp.succeeds('property access: owner grants access to one property',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.property_access (organization_id, membership_id, property_id) values (%L, %L, %L) returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('mA2'), pg_temp.ctx('pA1'))));
select pg_temp.is('property access: receptionist now sees that property',
  pg_temp.as_user(pg_temp.ctx('uA2'), 'select count(*)::text from public.properties'), '1');

-- Overrides
select pg_temp.succeeds('overrides: owner grants finance.view to the receptionist',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.membership_permissions (organization_id, membership_id, permission_key, effect) values (%L, %L, ''finance.view'', ''grant'') returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('mA2'))));
select pg_temp.is('overrides: grant takes effect',
  pg_temp.as_user(pg_temp.ctx('uA2'), $q$select private.has_permission('finance.view')::text$q$), 'true');
select pg_temp.succeeds('overrides: owner denies bookings.create to the receptionist',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.membership_permissions (organization_id, membership_id, permission_key, effect) values (%L, %L, ''bookings.create'', ''deny'') returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('mA2'))));
select pg_temp.is('overrides: deny beats the role',
  pg_temp.as_user(pg_temp.ctx('uA2'), $q$select private.has_permission('bookings.create')::text$q$), 'false');

-- ==================================================== privilege escalation

select pg_temp.is('escalation: administrator cannot modify the owner membership',
  pg_temp.as_user(pg_temp.ctx('uA3'),
    format('with x as (update public.memberships set status = ''disabled'' where id = %L returning 1) select count(*)::text from x', pg_temp.ctx('mA'))), '0');
select pg_temp.fails('escalation: administrator cannot promote someone to owner',
  pg_temp.as_user(pg_temp.ctx('uA3'),
    format('update public.memberships set role_id = %L where id = %L returning ''x''', pg_temp.ctx('roleOwnerA'), pg_temp.ctx('mA2'))));
select pg_temp.is('escalation: nobody edits their own membership',
  pg_temp.as_user(pg_temp.ctx('uA3'),
    format('with x as (update public.memberships set all_properties = true where id = %L returning 1) select count(*)::text from x', pg_temp.ctx('mA3'))), '0');
select pg_temp.fails('escalation: nobody grants a permission to themselves',
  pg_temp.as_user(pg_temp.ctx('uA3'),
    format('insert into public.membership_permissions (organization_id, membership_id, permission_key, effect) values (%L, %L, ''payment_accounts.manage'', ''grant'') returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('mA3'))));
select pg_temp.fails('escalation: administrator cannot grant a permission it does not hold',
  pg_temp.as_user(pg_temp.ctx('uA3'),
    format('insert into public.membership_permissions (organization_id, membership_id, permission_key, effect) values (%L, %L, ''payment_accounts.manage'', ''grant'') returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('mA2'))));
select pg_temp.put('roleCustomA', pg_temp.as_user(pg_temp.ctx('uA3'),
  format('insert into public.roles (organization_id, key, name) values (%L, ''night_shift'', ''Night shift'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.succeeds('roles: administrator creates a custom role', pg_temp.ctx('roleCustomA'));
select pg_temp.succeeds('roles: administrator adds a permission it holds',
  pg_temp.as_user(pg_temp.ctx('uA3'),
    format('insert into public.role_permissions (organization_id, role_id, permission_key) values (%L, %L, ''bookings.view'') returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('roleCustomA'))));
select pg_temp.fails('escalation: administrator cannot add a permission it does not hold to a role',
  pg_temp.as_user(pg_temp.ctx('uA3'),
    format('insert into public.role_permissions (organization_id, role_id, permission_key) values (%L, %L, ''payment_accounts.manage'') returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('roleCustomA'))));
select pg_temp.fails('escalation: system roles cannot be edited',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.role_permissions (organization_id, role_id, permission_key) values (%L, %L, ''finance.view'') returning ''x''',
           pg_temp.ctx('orgA'), pg_temp.ctx('roleStaffA'))));
select pg_temp.fails('escalation: a custom role cannot be flagged as system',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.roles (organization_id, key, name, is_system) values (%L, ''fake'', ''Fake'', true) returning id::text', pg_temp.ctx('orgA'))));

select pg_temp.fails('integrity: the last owner cannot be disabled',
  pg_temp.as_admin(format('update public.memberships set status = ''disabled'' where id = %L returning ''x''', pg_temp.ctx('mA'))),
  'last_owner_cannot_be_removed');
select pg_temp.fails('integrity: the last owner cannot be deleted',
  pg_temp.as_admin(format('delete from public.memberships where id = %L returning ''x''', pg_temp.ctx('mA'))),
  'last_owner_cannot_be_removed');

-- ================================================ platform owner boundaries

select pg_temp.is('platform: owner sees every organization',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select count(*)::text from public.organizations where id in (%L, %L)', pg_temp.ctx('orgA'), pg_temp.ctx('orgB')), 'aal2', 0), '2');
select pg_temp.is('platform: owner without MFA sees no organization',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select count(*)::text from public.organizations', 'aal1'), '0');
select pg_temp.is('platform: owner cannot read tenant properties (no impersonation)',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select count(*)::text from public.properties', 'aal2', 0), '0');
select pg_temp.is('platform: owner cannot read tenant memberships',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select count(*)::text from public.memberships', 'aal2', 0), '0');
select pg_temp.is('platform: usage counters are available without tenant content',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select properties::text || ''/'' || users::text from public.platform_organization_usage(%L)', pg_temp.ctx('orgA')), 'aal2', 0), '1/3');
select pg_temp.fails('platform: organization owner cannot read usage of another organization',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('select properties::text from public.platform_organization_usage(%L)', pg_temp.ctx('orgB'))), 'forbidden');
select pg_temp.fails('platform: organization owner cannot change organization status',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('select public.platform_set_organization_status(%L, ''suspended'')::text', pg_temp.ctx('orgB'))), 'forbidden');
select pg_temp.is('platform: organization owner cannot edit plan limits',
  pg_temp.as_user(pg_temp.ctx('uA'),
    'with x as (update public.plan_features set value = ''99'' where key = ''max_properties'' returning 1) select count(*)::text from x'), '0');
select pg_temp.fails('platform: the owner row cannot be changed through the API',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('update public.platform_owner set user_id = %L returning ''x''', pg_temp.ctx('uS')), 'aal2', 0));

-- Critical operations need a recent MFA verification (step-up).
select pg_temp.fails('step-up: suspending with a stale MFA verification is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_set_organization_status(%L, ''suspended'')::text', pg_temp.ctx('orgA')), 'aal2', 3600),
  'mfa_reauthentication_required');
select pg_temp.fails('step-up: editing plan limits with a stale MFA verification is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    'update public.plan_features set value = ''2'' where key = ''max_properties'' returning ''x''', 'aal2', 3600));

-- ====================================== plan limits are data, not code

select pg_temp.succeeds('plan limits: owner raises Starter max_properties to 2 from data',
  pg_temp.as_user(pg_temp.ctx('uP'),
    'update public.plan_features pf set value = ''2'' from public.plans p where p.id = pf.plan_id and p.code = ''starter'' and pf.key = ''max_properties'' returning ''x''',
    'aal2', 0));
select pg_temp.succeeds('plan limits: the 2nd property is now accepted without code changes',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.properties (organization_id, name, slug) values (%L, ''Second'', ''second-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.fails('plan limits: and the 3rd is rejected again',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.properties (organization_id, name, slug) values (%L, ''Third'', ''third-a'') returning id::text', pg_temp.ctx('orgA'))),
  'plan_limit_reached:max_properties');

-- ============================================================= suspension

select pg_temp.succeeds('suspension: platform owner suspends organization A',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_set_organization_status(%L, ''suspended'')::text', pg_temp.ctx('orgA')), 'aal2', 0));
select pg_temp.is('suspension: members can still read',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select count(*)::text from public.properties'), '2');
select pg_temp.is('suspension: updates are blocked',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('with x as (update public.properties set name = ''Changed'' where id = %L returning 1) select count(*)::text from x', pg_temp.ctx('pA1'))), '0');
select pg_temp.fails('suspension: inserts are blocked',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('insert into public.roles (organization_id, key, name) values (%L, ''late'', ''Late'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.fails('suspension: invitations are blocked',
  pg_temp.as_user(pg_temp.ctx('uA'), format('select public.create_invitation(%L, %L)', 'z@test.invalid', pg_temp.ctx('roleStaffA'))),
  'forbidden');
select pg_temp.succeeds('suspension: platform owner deactivates organization A',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_set_organization_status(%L, ''deactivated'')::text', pg_temp.ctx('orgA')), 'aal2', 0));
select pg_temp.is('deactivation: members lose read access',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select count(*)::text from public.properties'), '0');
select pg_temp.is('deactivation: organization B is unaffected',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.properties'), '1');
select pg_temp.succeeds('suspension: platform owner reactivates organization A',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_set_organization_status(%L, ''active'')::text', pg_temp.ctx('orgA')), 'aal2', 0));
select pg_temp.is('suspension: writes work again after reactivation',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('with x as (update public.properties set name = ''Cabanas A (renamed)'' where id = %L returning 1) select count(*)::text from x', pg_temp.ctx('pA1'))), '1');

-- ================================================================== audit

select pg_temp.is('audit: membership creation is recorded',
  (select (count(*) >= 3)::text from public.audit_log
    where organization_id = pg_temp.ctx('orgA')::uuid and entity_type = 'memberships' and action = 'insert'), 'true');
select pg_temp.is('audit: status changes are recorded with the platform owner as actor',
  (select (count(*) >= 3)::text from public.audit_log
    where organization_id = pg_temp.ctx('orgA')::uuid and entity_type = 'organizations'
      and action = 'update' and actor_type = 'platform_owner'), 'true');
select pg_temp.is('audit: plan limit changes are recorded',
  (select (count(*) >= 1)::text from public.audit_log
    where entity_type = 'plan_features' and action = 'update' and actor_user_id = pg_temp.ctx('uP')::uuid), 'true');
select pg_temp.is('audit: permission overrides are recorded',
  (select (count(*) >= 2)::text from public.audit_log
    where organization_id = pg_temp.ctx('orgA')::uuid and entity_type = 'membership_permissions'), 'true');
select pg_temp.is('audit: metadata carries no email addresses',
  (select count(*)::text from public.audit_log
    where occurred_at >= transaction_timestamp() and metadata::text like '%@%'), '0');
select pg_temp.fails('audit: rows cannot be updated',
  pg_temp.as_admin('update public.audit_log set action = ''tampered'' where occurred_at >= transaction_timestamp() returning ''x'''),
  'audit_log_is_append_only');
select pg_temp.fails('audit: rows cannot be deleted',
  pg_temp.as_admin('delete from public.audit_log where occurred_at >= transaction_timestamp() returning ''x'''),
  'audit_log_is_append_only');
select pg_temp.is('audit: owner of A reads its own audit trail',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select (count(*) > 0)::text from public.audit_log'), 'true');
select pg_temp.is('audit: owner of A reads nothing from B or the platform',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('select count(*)::text from public.audit_log where organization_id is distinct from %L', pg_temp.ctx('orgA'))), '0');

-- ================================================================ profile email

select pg_temp.is('profile email: created with the account',
  pg_temp.as_admin(format('select email from public.profiles where user_id = %L', pg_temp.ctx('uA'))),
  'owner-a@test.invalid');
select pg_temp.is('profile email: follows an email change',
  pg_temp.as_admin(format($q$
    with u as (update auth.users set email = 'renamed-a@test.invalid' where id = %L returning id)
    select 'changed' from u $q$, pg_temp.ctx('uA'))),
  'changed');
select pg_temp.is('profile email: the change is visible afterwards',
  pg_temp.as_admin(format('select email from public.profiles where user_id = %L', pg_temp.ctx('uA'))),
  'renamed-a@test.invalid');
select pg_temp.is('profile email: a colleague in the same organization can read it',
  pg_temp.as_user(pg_temp.ctx('uA2'),
    format('select email from public.profiles where user_id = %L', pg_temp.ctx('uA'))), 'renamed-a@test.invalid');
select pg_temp.is('profile email: another organization cannot read it',
  pg_temp.as_user(pg_temp.ctx('uB'),
    format('select count(*)::text from public.profiles where user_id = %L', pg_temp.ctx('uA'))), '0');
select pg_temp.fails('profile email: a user cannot write it',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format($q$update public.profiles set email = 'x@test.invalid' where user_id = %L returning 'x'$q$, pg_temp.ctx('uA'))),
  'permission denied');
select pg_temp.fails('profile email: anonymous cannot read profiles',
  pg_temp.as_anon('select count(*)::text from public.profiles'), 'permission denied');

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
