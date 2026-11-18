-- R-02, M1b: second barrier for guests.guest_account_id (the link between a per-organization guest row and a guest account).
--
-- After M1 the column privilege already stops the API roles from changing it; this trigger is the barrier that remains if a
-- table-wide UPDATE privilege ever comes back. Only the system may change the link.
-- SECURITY INVOKER on purpose: current_user must be the real caller. SECURITY DEFINER functions (owner postgres, for example
-- account_create_booking) and referential actions (ON DELETE SET NULL when an Auth user is deleted, which run as the table
-- owner) are allowed.
-- Reversal: supabase/reversals/R_M1b.sql.

create or replace function private.guard_guest_account_link()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.guest_account_id is distinct from old.guest_account_id
     and current_user in ('anon', 'authenticated') then
    raise exception 'guest_account_link_is_managed_by_the_system' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists guests_guard_account_link on public.guests;
create trigger guests_guard_account_link
  before update of guest_account_id on public.guests
  for each row execute function private.guard_guest_account_link();

-- A new function is executable by PUBLIC by PostgreSQL's built-in default: close it, like every other private function.
-- Trigger functions need no EXECUTE at firing time (the privilege is checked when the trigger is created).
revoke all on function private.guard_guest_account_link() from public, anon, authenticated;
