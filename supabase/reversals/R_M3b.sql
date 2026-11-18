-- REVERSAL of M3b (20261118000005): gives service_role back what it had before. Apply BEFORE R_M3a.
-- Restores the state measured in production on 2026-11-17: ALL on every table and sequence in public, EXECUTE on every function in
-- public, and EXECUTE on the functions of private that migrations 2 to 11 granted by name. The functions of private created
-- afterwards were never granted to service_role by name, so they are taken out again below (site_media_org stays reachable through
-- PUBLIC, as before).
grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
grant execute on all functions in schema private to service_role;
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'private'::regnamespace
       and p.proname in ('payment_state', 'require_fresh_mfa', 'require_strict_mfa', 'guard_guest_account_link', 'site_media_org')
  loop
    execute format('revoke execute on function %s from service_role', f);
  end loop;
end $$;
