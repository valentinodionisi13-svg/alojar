-- Phase 5: a guest looks up their booking with its code and the last four digits of their phone.
-- Anonymous callable. Any mismatch answers the same way ('booking_not_found'), so the answer never
-- reveals whether a code exists. The result holds no personal data about the guest.

create or replace function public.site_booking_lookup(p_subdomain text, p_code text, p_phone_last4 text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.property_sites;
  b public.bookings;
  g public.guests;
  digits text := regexp_replace(coalesce(p_phone_last4, ''), '\D', '', 'g');
  wanted text := upper(btrim(coalesce(p_code, '')));
begin
  s := private.published_site(p_subdomain);
  if s.id is null or wanted !~ '^[A-Z0-9]{6}$' or length(digits) <> 4 then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  perform private.release_expired_holds(s.organization_id);

  select * into b from public.bookings
   where organization_id = s.organization_id and property_id = s.property_id and code = wanted;
  if not found then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;
  select * into g from public.guests where organization_id = b.organization_id and id = b.guest_id;
  if right(regexp_replace(g.phone, '\D', '', 'g'), 4) <> digits then
    raise exception 'booking_not_found' using errcode = 'P0001';
  end if;

  return (
    select jsonb_build_object(
      'code', b.code,
      'status', b.status,
      'check_in', b.check_in,
      'check_out', b.check_out,
      'guests', b.guests_count,
      'total_minor', b.total_minor,
      'paid_minor', private.booking_paid(b.id),
      'currency', b.currency,
      'property_name', p.name,
      'unit_type_name', t.name,
      'hold_expires_at', case when b.status = 'pending_payment' then b.hold_expires_at end)
      from public.properties p, public.unit_types t
     where p.id = b.property_id and t.id = b.unit_type_id);
end $$;

revoke all on function public.site_booking_lookup(text, text, text) from public;
grant execute on function public.site_booking_lookup(text, text, text) to anon, authenticated;
