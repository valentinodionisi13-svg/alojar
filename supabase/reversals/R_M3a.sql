-- REVERSAL of M3a (20261118000004): removes the column-level grants it added. On a database with Supabase's defaults service_role
-- still has ALL on those tables through the defaults, so nothing it can do today is removed.
revoke select (id, booking_id, amount_minor) on public.payment_links from service_role;
revoke select (id, booking_id, kind, amount_minor, provider_payment_id) on public.payments from service_role;
revoke select (id, organization_id, property_id, unit_type_id, guest_id, code, status, check_in, check_out, guests_count, total_minor, currency)
  on public.bookings from service_role;
revoke select (id, organization_id, property_id, name) on public.unit_types from service_role;
revoke select (id, organization_id, name) on public.properties from service_role;
revoke select (id, organization_id, full_name, email) on public.guests from service_role;
revoke select (provider, provider_user_id, access_token_enc) on public.payment_accounts from service_role;
