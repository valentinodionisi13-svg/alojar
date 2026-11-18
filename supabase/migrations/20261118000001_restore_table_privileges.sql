-- R-02, M1: restore the table privileges the earlier migrations intended, and close the existing sequences (decision D13).
--
-- Supabase grants every new table in public to anon and authenticated by default. Migration 3 revoked that once, for the
-- tables that existed then; nine tables created later (migrations 7, 8, 9 and 14.2) kept the default grants.
-- A REVOKE on a table also removes its column-level privileges, so what the migrations intended is granted again right after.
-- RLS and every policy stay as they are: this only restores the second barrier.
-- Idempotent: running it twice leaves the same state. Reversal: supabase/reversals/R_M1.sql.

revoke all on table
  public.booking_nights, public.bookings, public.guests, public.payments,
  public.platform_organization_notes, public.rates, public.unit_occupancy,
  public.unit_types, public.units
from anon, authenticated;

-- Read-only tables: every write goes through the SECURITY DEFINER functions.
grant select on
  public.booking_nights, public.bookings, public.payments,
  public.unit_occupancy, public.platform_organization_notes
to authenticated;

-- Guests are created only by the booking functions; staff may read them and correct three fields.
grant select, update (full_name, phone, email) on public.guests to authenticated;

grant select,
      insert (organization_id, property_id, name, description, kind, max_guests, bedrooms, amenities, sort_order),
      update (name, description, max_guests, bedrooms, amenities, sort_order, status, archived_at)
  on public.unit_types to authenticated;

grant select,
      insert (organization_id, property_id, unit_type_id, name, sort_order),
      update (name, sort_order, status, archived_at)
  on public.units to authenticated;

grant select,
      insert (organization_id, property_id, unit_type_id, name, period, price_minor, min_nights),
      update (name, period, price_minor, min_nights),
      delete
  on public.rates to authenticated;

-- The only sequence (audit_log identity) is written by SECURITY DEFINER triggers; API roles never need it.
revoke all on all sequences in schema public from anon, authenticated;
