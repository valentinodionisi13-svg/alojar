-- R-02, M3a (decision D16): explicit, minimal privileges for service_role, each one tied to a real operation of the code.
--
-- Until now service_role works only because Supabase's default privileges give it everything on every table created after
-- migration 3: a project or a test database without those defaults has no way to read the payment tables the webhook and the
-- paid-payment e-mail need. This migration states what the code really needs. It is ADDITIVE: on a database that still carries
-- Supabase's defaults it changes nothing in practice (taking away the excess is M3b, 20261118000005, a separate migration).
-- Idempotent. Reversal: supabase/reversals/R_M3a.sql.
--
-- The service-role client (src/lib/supabase/admin.ts) is used only by the Mercado Pago webhook, the hold-expiry cron, the
-- checkout and the paid-payment e-mail. It reads tables only here, and writes only through SECURITY DEFINER functions
-- (begin/finish_webhook_event, record_provider_payment, record_provider_refund, cancel_provider_link, checkout_prepare/attach/
-- discard/release/rotate_tokens, expire_held_bookings), which already have their explicit EXECUTE grants (migrations 10, 11, 12).
--
-- Reads and the columns they touch (a column in a WHERE or a join needs SELECT as well):
--   src/modules/payments/mercadopago/notifications.ts:61  payment_accounts: access_token_enc, filtered by provider and provider_user_id
--   src/modules/payments/mercadopago/notifications.ts:81  payments: id, filtered by provider_payment_id
--   src/modules/payments/paid-email.ts:25                 payment_links: booking_id, amount_minor, filtered by id
--   src/modules/payments/paid-email.ts:36                 bookings with unit_types(name, properties(name)) and guests(full_name, email); PostgREST joins
--                                                         on the composite keys (organization_id, property_id, unit_type_id) and (organization_id, guest_id)
--   src/modules/payments/paid-email.ts:40                 payments: kind, amount_minor, filtered by booking_id
-- Nothing else is granted: no refresh token, no checkout URL or provider order id, no payment reference or method.

grant select (id, booking_id, amount_minor) on public.payment_links to service_role;

grant select (id, booking_id, kind, amount_minor, provider_payment_id) on public.payments to service_role;

grant select (id, organization_id, property_id, unit_type_id, guest_id, code, status, check_in, check_out, guests_count, total_minor, currency)
  on public.bookings to service_role;

grant select (id, organization_id, property_id, name) on public.unit_types to service_role;

grant select (id, organization_id, name) on public.properties to service_role;

grant select (id, organization_id, full_name, email) on public.guests to service_role;

grant select (provider, provider_user_id, access_token_enc) on public.payment_accounts to service_role;
