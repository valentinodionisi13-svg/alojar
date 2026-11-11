-- Removes everything demo/seed.sql created. DEVELOPMENT PROJECT ONLY.
do $$
begin
  delete from public.organizations where slug = 'demo-cabanas';
  delete from auth.users where email = 'demo@demo.invalid';
end $$;
select (select count(*) from public.organizations where slug = 'demo-cabanas') as demo_orgs,
       (select count(*) from auth.users where email = 'demo@demo.invalid') as demo_users;
