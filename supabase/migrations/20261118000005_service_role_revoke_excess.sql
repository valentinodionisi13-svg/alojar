-- R-02, M3b (decision D17, approved): take away from service_role what the code does not need.
--
-- A leaked service-role key (it bypasses RLS) could read and rewrite every table: ALL on 31 tables, the identity sequence, 53 functions
-- in public and 43 of the 46 in private. After this it can do only what M3a grants plus the eleven functions below.
--
-- DEPENDS ON M3a (20261118000004): this file re-grants M3a's privileges because the REVOKE below also removes column-level ones.
-- Apply it after M3a and before M2b (20261118000006). Reversal: supabase/reversals/R_M3b.sql (apply it BEFORE R_M3a).
-- The code that used to need the broad privilege is already fixed: scripts/bootstrap-owner.ts used to insert into platform_owner with
-- this key; it now only checks the account and prints the SQL for the operator to paste as postgres.
--
-- Every one of the eleven functions is SECURITY DEFINER with an empty search_path and owner postgres, so it calls the functions of
-- private with its owner's rights.

revoke all on all tables    in schema public from service_role;
revoke all on all sequences in schema public from service_role;
revoke execute on all functions in schema public from service_role;

-- Private functions: they are called by the SECURITY DEFINER functions above (which run as their owner), by RLS policies (not
-- evaluated for a role that bypasses RLS) and by triggers (EXECUTE is checked when the trigger is created, not when it fires).
-- No column default calls one. The code never calls them with this key.
revoke execute on all functions in schema private from service_role;

-- re-grant exactly what M3a grants (the revoke above also removed the column privileges)
grant select (id, booking_id, amount_minor) on public.payment_links to service_role;
grant select (id, booking_id, kind, amount_minor, provider_payment_id) on public.payments to service_role;
grant select (id, organization_id, property_id, unit_type_id, guest_id, code, status, check_in, check_out, guests_count, total_minor, currency)
  on public.bookings to service_role;
grant select (id, organization_id, property_id, name) on public.unit_types to service_role;
grant select (id, organization_id, name) on public.properties to service_role;
grant select (id, organization_id, full_name, email) on public.guests to service_role;
grant select (provider, provider_user_id, access_token_enc) on public.payment_accounts to service_role;

-- the functions the code calls with this key (by name, so the argument lists are not repeated)
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('begin_webhook_event', 'finish_webhook_event', 'record_provider_payment', 'record_provider_refund',
                         'cancel_provider_link', 'checkout_prepare', 'checkout_attach', 'checkout_discard',
                         'checkout_release', 'checkout_rotate_tokens', 'expire_held_bookings')
  loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
