-- Removes everything seed.sql created. DEVELOPMENT PROJECT ONLY.
do $$
begin
  delete from public.platform_owner where user_id in (select id from auth.users where email like '%@e2e.invalid');
  delete from public.organizations where slug like 'e2e-%';
  delete from auth.users where email like '%@e2e.invalid';
end $$;

select
  (select count(*) from auth.users where email like '%@e2e.invalid') as e2e_users,
  (select count(*) from public.organizations where slug like 'e2e-%') as e2e_orgs,
  (select count(*) from public.platform_owner) as platform_owner_rows;
