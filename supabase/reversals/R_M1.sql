-- REVERSAL of M1 (20261118000001). It REOPENS the exposure described in R-02: only with the owner's explicit authorization.
-- Restores the state of a project that carries Supabase's default privileges. Apply after R_M1b.
grant all on table public.booking_nights, public.bookings, public.guests, public.payments, public.rates,
  public.unit_occupancy, public.unit_types, public.units to anon, authenticated;
-- the notes table never had INSERT or UPDATE for authenticated (migration 14.3 revoked them): they are not restored
grant all on table public.platform_organization_notes to anon, authenticated;
revoke insert, update on public.platform_organization_notes from authenticated;
grant all on all sequences in schema public to anon, authenticated;
