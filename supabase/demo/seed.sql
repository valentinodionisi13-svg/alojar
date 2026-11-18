-- Demo data to look at the panel on the DEVELOPMENT project. Never run on production.
-- One organization "Demo Cabañas del Lago" (Professional plan) with its owner.
--   email:    demo@demo.invalid
--   password: Demo-Passw0rd!
-- Removed by teardown.sql. Safe to run twice.
-- Test data is identified as explained in supabase/e2e/seed.sql (marker in app_metadata + reserved address); a real
-- organization called "demo-..." is never touched: the script refuses to run next to it.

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
-- >>> remove test data of one scope (identical in the four loader scripts except the scope on the first line)
do $$
declare
  s constant text := 'demo';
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
  pw text := crypt('Demo-Passw0rd!', gen_salt('bf'));
  uid uuid := 'de000000-0000-4000-8000-000000000001';
  org uuid;
  prop uuid;
  cab uuid;
  hab uuid;
  suite uuid;
  cab1 uuid;
  cab2 uuid;
  monday date := date_trunc('week', current_date)::date;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', 'demo@demo.invalid', pw, now(),
          '{"provider":"email","providers":["email"],"test_data":"demo"}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text, 'email',
          jsonb_build_object('sub', uid::text, 'email', 'demo@demo.invalid', 'email_verified', true), now(), now(), now());

  insert into public.organizations (name, slug) values ('Demo Cabañas del Lago', 'demo-cabanas') returning id into org;
  insert into public.subscriptions (organization_id, plan_id, status, current_period_start)
  values (org, (select id from public.plans where code = 'professional'), 'active', current_date);
  perform private.seed_system_roles(org);
  insert into public.memberships (organization_id, user_id, role_id, all_properties)
  values (org, uid, (select id from public.roles where organization_id = org and is_system and key = 'owner'), true);
  update public.profiles set full_name = 'Valen (demo)' where user_id = uid;

  insert into public.properties (organization_id, name, slug) values (org, 'Cabañas del Lago', 'cabanas-del-lago') returning id into prop;

  insert into public.unit_types (organization_id, property_id, name, description, kind, max_guests, bedrooms, amenities, sort_order)
  values (org, prop, 'Cabaña del bosque', 'Cabaña de madera con deck, parrilla propia y vista al bosque.', 'individual', 4, 2,
          array['wifi','parking','grill','kitchen','airConditioning','view'], 1) returning id into cab;
  insert into public.unit_types (organization_id, property_id, name, description, kind, max_guests, bedrooms, amenities, sort_order)
  values (org, prop, 'Habitación doble', 'Habitación con baño privado y desayuno incluido.', 'pooled', 2, 1,
          array['wifi','breakfast','tv','heating'], 2) returning id into hab;
  insert into public.unit_types (organization_id, property_id, name, description, kind, max_guests, bedrooms, amenities, sort_order)
  values (org, prop, 'Suite con pileta', 'Suite amplia con pileta privada.', 'individual', 3, 1,
          array['wifi','pool','airConditioning','tv','view'], 3) returning id into suite;

  insert into public.units (organization_id, property_id, unit_type_id, name, sort_order)
  values (org, prop, cab, 'Cabaña 1', 1) returning id into cab1;
  insert into public.units (organization_id, property_id, unit_type_id, name, sort_order)
  values (org, prop, cab, 'Cabaña 2', 2) returning id into cab2;
  insert into public.units (organization_id, property_id, unit_type_id, name, sort_order)
  select org, prop, hab, 'Slot ' || g, g from generate_series(1, 4) g;
  insert into public.units (organization_id, property_id, unit_type_id, name, sort_order)
  values (org, prop, suite, 'Suite 1', 1);

  insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor, min_nights)
  values (org, prop, cab, 'Base', 8500000, 2), (org, prop, hab, 'Base', 4200000, 1), (org, prop, suite, 'Base', 13500000, 2);
  insert into public.rates (organization_id, property_id, unit_type_id, name, period, price_minor, min_nights)
  values (org, prop, cab, 'Temporada alta', daterange(date_trunc('year', current_date + 31)::date + 0, date_trunc('year', current_date + 31)::date + 59), 12000000, 3);

  -- Blocks this week and next, so the calendar has something to show.
  insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind, reason, created_by)
  values (org, prop, cab1, daterange(monday + 1, monday + 4), 'block', 'Pintura', uid),
         (org, prop, cab2, daterange(monday + 4, monday + 10), 'block', 'Uso familiar', uid);
  insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind, reason, created_by)
  select org, prop, u.id, daterange(monday + 2, monday + 5), 'block', 'Fumigación', uid
    from public.units u where u.unit_type_id = hab order by u.name limit 2;
end $$;

select email from auth.users where email = 'demo@demo.invalid';

commit;
