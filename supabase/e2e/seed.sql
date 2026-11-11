-- Test data for the browser tests (npm run test:e2e). DEVELOPMENT PROJECT ONLY.
-- Everything uses @e2e.invalid addresses and slugs starting with "e2e-", and is
-- removed by teardown.sql. Safe to run twice.
--
--   owner-a   owner of organization A (starter plan: 1 property, 3 users)
--   invitee   confirmed account with no membership (accepts an invitation in the test)
--   owner-b   owner of organization B (isolation checks)
--   platform  the platform owner while the tests run (removed at the end)
-- Password for all of them: E2e-Passw0rd!

do $$
declare
  pw text := crypt('E2e-Passw0rd!', gen_salt('bf'));
  starter uuid := (select id from public.plans where code = 'starter');
  org uuid;
  u record;
begin
  -- Clean any leftovers from an interrupted run.
  delete from public.platform_owner where user_id in (select id from auth.users where email like '%@e2e.invalid');
  delete from public.organizations where slug like 'e2e-%';
  delete from auth.users where email like '%@e2e.invalid';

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
            '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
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
