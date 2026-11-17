-- Test data for the browser tests (npm run test:e2e). DEVELOPMENT PROJECT ONLY.
-- Everything uses @e2e.invalid addresses and slugs starting with "e2e-", and is
-- removed by teardown.sql. Safe to run twice.
--
--   owner-a   owner of organization A (starter plan: 1 property, 3 users)
--   invitee   confirmed account with no membership (accepts an invitation in the test)
--   owner-b   owner of organization B (isolation checks)
--   platform  the platform owner while the tests run (removed at the end)
-- Password for all of them: E2e-Passw0rd!
--
-- What is test data (never decided by a name alone): a user is a test user only when Auth's app_metadata (which only
-- the server can write; a person cannot edit it) says test_data = 'e2e' or 'demo' AND its address is @e2e.invalid or
-- @demo.invalid. An organization is test data only when its slug has the matching prefix AND it has members or
-- invitations AND every one of them is a test user or a reserved test address. A real organization whose slug happens
-- to be "e2e-..." or "demo-..." is never identified as test data: this script refuses to run next to it.

-- The whole file is ONE transaction that starts before the guard. If the guard raises, the transaction is aborted:
-- every later statement fails with "current transaction is aborted" and the final COMMIT turns into a ROLLBACK, so
-- nothing is written even when psql keeps going after an error (ON_ERROR_STOP off). It does not depend on any psql option.
begin;

-- >>> test-data identity (identical in the four loader scripts; scripts/e2e-target.test.ts compares them)
create temp table sg_test_users on commit drop as
  select u.id, u.raw_app_meta_data ->> 'test_data' as scope
    from auth.users u
   where u.raw_app_meta_data ->> 'test_data' in ('e2e', 'demo')
     and lower(u.email) like '%@' || (u.raw_app_meta_data ->> 'test_data') || '.invalid';

create temp table sg_test_orgs on commit drop as
  select o.id, split_part(o.slug, '-', 1) as scope
    from public.organizations o
   where (o.slug like 'e2e-%' or o.slug like 'demo-%')
     and (o.contact_email is null or lower(o.contact_email) like '%@' || split_part(o.slug, '-', 1) || '.invalid')
     and (exists (select 1 from public.memberships m where m.organization_id = o.id)
          or exists (select 1 from public.invitations i where i.organization_id = o.id))
     and not exists (select 1 from public.memberships m
                      where m.organization_id = o.id
                        and not exists (select 1 from sg_test_users t where t.id = m.user_id and t.scope = split_part(o.slug, '-', 1)))
     and not exists (select 1 from public.invitations i
                      where i.organization_id = o.id
                        and (lower(i.email) not like '%@' || split_part(o.slug, '-', 1) || '.invalid'
                             or (i.invited_by is not null
                                 and not exists (select 1 from sg_test_users t where t.id = i.invited_by and t.scope = split_part(o.slug, '-', 1)))));

do $$
begin
  if exists (select 1 from public.organizations o where not exists (select 1 from sg_test_orgs t where t.id = o.id)) then
    raise exception 'refusing to run: this database holds organizations that are not positively identified as test data';
  end if;
  if exists (select 1 from auth.users u where lower(u.email) ~ '@(e2e|demo)\.invalid$' and not exists (select 1 from sg_test_users t where t.id = u.id)) then
    raise exception 'refusing to run: users with a reserved test address exist but are not marked as test users';
  end if;
end $$;
-- <<< test-data identity

-- >>> e2e platform-owner guard
do $$
begin
  if exists (select 1 from public.platform_owner po where not exists (select 1 from sg_test_users t where t.id = po.user_id and t.scope = 'e2e')) then
    raise exception 'refusing to run: this database has a platform owner that is not an e2e test user';
  end if;
end $$;
-- <<< e2e platform-owner guard

-- >>> remove test data of one scope (identical in the four loader scripts except the scope on the first line)
do $$
declare
  s constant text := 'e2e';
  ids uuid[];
  stuck bigint;
begin
  select coalesce(array_agg(id), '{}') into ids from sg_test_orgs where scope = s;
  -- A payment can never be deleted (rule 9: the trigger payments_no_delete always raises), and it holds its booking,
  -- guest and organization in place. Refusing here keeps the failure explicit and the transaction whole.
  select count(*) into stuck from public.payments where organization_id = any (ids);
  if stuck > 0 then
    raise exception 'refusing to run: % payment(s) of test organizations can never be deleted (payments are immutable, rule 9); recreate the database instead', stuck;
  end if;
  -- Order taken from the foreign keys that are neither CASCADE nor SET NULL: payment_links -> bookings,
  -- unit_occupancy -> bookings (RESTRICT) and bookings -> guests, units and unit_types. Bookings have no foreign key
  -- to the organization, so deleting it never removes them: they go first (booking_nights cascade with them).
  delete from public.payment_links where organization_id = any (ids);
  delete from public.unit_occupancy where organization_id = any (ids);
  delete from public.bookings where organization_id = any (ids);
  delete from public.platform_owner where user_id in (select id from sg_test_users where scope = s);
  delete from public.organizations where id = any (ids);
  delete from auth.users where id in (select id from sg_test_users where scope = s);
end $$;
-- <<< remove test data of one scope

do $$
declare
  pw text := crypt('E2e-Passw0rd!', gen_salt('bf'));
  starter uuid := (select id from public.plans where code = 'starter');
  org uuid;
  u record;
begin
  for u in select * from (values
    ('e2e00000-0000-4000-8000-00000000000a'::uuid, 'owner-a@e2e.invalid'),
    ('e2e00000-0000-4000-8000-0000000000b0'::uuid, 'owner-b@e2e.invalid'),
    ('e2e00000-0000-4000-8000-0000000000c0'::uuid, 'invitee@e2e.invalid'),
    ('e2e00000-0000-4000-8000-0000000000d0'::uuid, 'platform@e2e.invalid')
  ) as t(id, email) loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, pw, now(),
            '{"provider":"email","providers":["email"],"test_data":"e2e"}', '{}', now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), u.id, u.id::text, 'email',
            jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now(), now());
  end loop;

  for u in select * from (values
    ('E2E Organización A', 'e2e-org-a', 'e2e00000-0000-4000-8000-00000000000a'::uuid),
    ('E2E Organización B', 'e2e-org-b', 'e2e00000-0000-4000-8000-0000000000b0'::uuid)
  ) as t(name, slug, owner_id) loop
    insert into public.organizations (name, slug) values (u.name, u.slug) returning id into org;
    insert into public.subscriptions (organization_id, plan_id, status, current_period_start)
    values (org, starter, 'active', current_date);
    perform private.seed_system_roles(org);
    insert into public.memberships (organization_id, user_id, role_id, all_properties)
    values (org, u.owner_id,
            (select id from public.roles where organization_id = org and is_system and key = 'owner'), true);
    update public.profiles set full_name = 'Dueño ' || u.slug where user_id = u.owner_id;
  end loop;

  insert into public.platform_owner (user_id) values ('e2e00000-0000-4000-8000-0000000000d0');
end $$;

select email from auth.users where email like '%@e2e.invalid' order by email;

commit;
