-- Removes everything seed.sql created (and what the browser tests created inside it). DEVELOPMENT PROJECT ONLY.
-- Only records positively identified as e2e test data are removed: see the note on identity in seed.sql. A real
-- organization is never touched, even when its slug starts with "e2e-"; the script refuses to run instead.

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

select
  (select count(*) from auth.users where email like '%@e2e.invalid') as e2e_users,
  (select count(*) from public.organizations where slug like 'e2e-%') as e2e_orgs,
  (select count(*) from public.platform_owner) as platform_owner_rows;

commit;
