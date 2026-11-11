-- Each profile keeps a copy of the account email so the team list can show who
-- is who. The copy is written only by a trigger on auth.users: clients can read
-- it (RLS: yourself and people in your organization) but never write it.

alter table public.profiles
  add column email text check (email is null or email = lower(email));

create or replace function private.sync_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (user_id, email)
  values (new.id, lower(new.email))
  on conflict (user_id) do update set email = excluded.email;
  return new;
end $$;

revoke all on function private.sync_profile() from public, anon;

create trigger auth_users_sync_profile
  after insert or update of email on auth.users
  for each row execute function private.sync_profile();

-- Accounts that already exist.
insert into public.profiles (user_id, email)
select id, lower(email) from auth.users
on conflict (user_id) do update set email = excluded.email;
