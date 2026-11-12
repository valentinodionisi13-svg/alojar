-- Phase 5 (database): public sites. Held bookings that wait for payment, one site per property,
-- payment settings per organization, and the functions a guest uses without an account.
-- Rules: 1 (organization_id + RLS), 2 (the organization comes from the site, never from the client),
-- 4 (only availability functions write unit_occupancy), 6 (minor units), 14 (guest identity apart),
-- 15 (settings are data). ADR 0019.
--
-- Not here on purpose: charging a guest through Mercado Pago needs the organization's encrypted token
-- without a signed-in user. That needs a service-role path for public checkout (rule 11) and waits for approval.

-- ------------------------------------------------------------ bookings: held state
alter table public.bookings drop constraint bookings_status_check;
alter table public.bookings
  add constraint bookings_status_check
  check (status in ('pending_payment', 'confirmed', 'checked_in', 'checked_out', 'cancelled'));
alter table public.bookings
  add column hold_expires_at timestamptz,
  add column source text not null default 'panel' check (source in ('panel', 'site')),
  add column pay_method text check (pay_method in ('mercadopago', 'transfer'));
alter table public.bookings
  add constraint bookings_hold_check check (status <> 'pending_payment' or hold_expires_at is not null);
create index bookings_pending_idx on public.bookings (hold_expires_at) where status = 'pending_payment';

-- ------------------------------------------------------------ property sites
create table public.property_sites (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  property_id     uuid not null,
  subdomain       text not null unique
                    check (subdomain ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'
                           and subdomain not in ('app', 'admin', 'www', 'api', 'mail', 'static', 'assets',
                                                 'staging', 'dev', 'platform', 'status', 'help', 'blog')),
  template        text not null default 'cabanas'
                    check (template in ('cabanas', 'costa', 'urbano', 'hostel', 'departamentos', 'boutique')),
  published       boolean not null default false,
  content         jsonb not null default '{}'::jsonb
                    check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 60000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (property_id),
  unique (organization_id, id),
  foreign key (organization_id, property_id) references public.properties (organization_id, id) on delete cascade
);
create index property_sites_org_property_idx on public.property_sites (organization_id, property_id);

create trigger property_sites_set_updated_at before update on public.property_sites
  for each row execute function private.set_updated_at();
create trigger audit_property_sites after insert or update or delete on public.property_sites
  for each row execute function private.audit_row_change();

alter table public.property_sites enable row level security;
revoke all on public.property_sites from anon, authenticated;
grant select, insert (organization_id, property_id, subdomain, template, published, content),
      update (subdomain, template, published, content)
  on public.property_sites to authenticated;
create policy property_sites_select on public.property_sites for select to authenticated
  using (organization_id = (select private.current_org_id()) and (select private.can_access_property(property_id))
         and (select private.has_permission('site.manage')));
create policy property_sites_insert on public.property_sites for insert to authenticated
  with check (organization_id = (select private.current_org_id()) and (select private.can_access_property(property_id))
              and (select private.has_permission('site.manage')) and (select private.org_is_writable()));
create policy property_sites_update on public.property_sites for update to authenticated
  using (organization_id = (select private.current_org_id()) and (select private.can_access_property(property_id))
         and (select private.has_permission('site.manage')) and (select private.org_is_writable()))
  with check (organization_id = (select private.current_org_id()) and (select private.can_access_property(property_id)));

-- ------------------------------------------------------------ payment settings (one row per organization)
create table public.payment_settings (
  organization_id     uuid primary key references public.organizations (id) on delete cascade,
  accept_mercadopago  boolean not null default true,
  accept_transfer     boolean not null default false,
  transfer_alias      text check (transfer_alias is null or transfer_alias ~ '^[A-Za-z0-9._-]{6,20}$'),
  whatsapp_phone      text check (whatsapp_phone is null or whatsapp_phone ~ '^[0-9]{8,15}$'),
  charge_mode         text not null default 'deposit' check (charge_mode in ('deposit', 'full')),
  transfer_hold_hours integer not null default 24 check (transfer_hold_hours between 1 and 168),
  updated_at          timestamptz not null default now(),
  check (not accept_transfer or (transfer_alias is not null and whatsapp_phone is not null))
);
alter table public.payment_settings enable row level security;
revoke all on public.payment_settings from anon, authenticated;
grant select on public.payment_settings to authenticated;
create policy payment_settings_select on public.payment_settings for select to authenticated
  using (organization_id = (select private.current_org_id()) and (select private.has_permission('payment_accounts.manage')));

create or replace function public.save_payment_settings(
  p_accept_mercadopago boolean, p_accept_transfer boolean, p_alias text, p_whatsapp text,
  p_charge_mode text, p_transfer_hold_hours integer)
returns void language plpgsql security definer set search_path = '' as $$
declare org uuid := private.current_org_id();
begin
  if org is null or not private.has_permission('payment_accounts.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if p_charge_mode not in ('deposit', 'full') or p_transfer_hold_hours not between 1 and 168 then
    raise exception 'invalid_settings' using errcode = 'P0001';
  end if;
  if p_accept_transfer and (nullif(btrim(p_alias), '') is null or nullif(btrim(p_whatsapp), '') is null) then
    raise exception 'transfer_needs_alias_and_whatsapp' using errcode = 'P0001';
  end if;
  insert into public.payment_settings (organization_id, accept_mercadopago, accept_transfer, transfer_alias,
                                       whatsapp_phone, charge_mode, transfer_hold_hours)
  values (org, p_accept_mercadopago, p_accept_transfer, nullif(btrim(p_alias), ''),
          nullif(regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g'), ''), p_charge_mode, p_transfer_hold_hours)
  on conflict (organization_id) do update
    set accept_mercadopago = excluded.accept_mercadopago, accept_transfer = excluded.accept_transfer,
        transfer_alias = excluded.transfer_alias, whatsapp_phone = excluded.whatsapp_phone,
        charge_mode = excluded.charge_mode, transfer_hold_hours = excluded.transfer_hold_hours, updated_at = now();
end $$;

-- ------------------------------------------------------------ expiring holds
-- Releases the dates of held bookings whose time ran out. Called before any availability read or write,
-- so correctness never depends on a job; the job only keeps the calendar tidy.
create or replace function private.release_expired_holds(p_org uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare released integer;
begin
  with expired as (
    update public.bookings
       set status = 'cancelled', cancelled_at = now(), cancel_reason = 'hold_expired'
     where status = 'pending_payment' and hold_expires_at <= now()
       and (p_org is null or organization_id = p_org)
    returning id)
  update public.unit_occupancy o set active = false, released_at = now()
   where o.active and o.booking_id in (select id from expired);
  get diagnostics released = row_count;
  return released;
end $$;

create or replace function public.expire_held_bookings()
returns integer language sql security definer set search_path = '' as $$
  select private.release_expired_holds(null)
$$;

-- ------------------------------------------------------------ panel: quote and booking functions, held-aware

create or replace function public.quote_stay(p_unit_type_id uuid, p_check_in date, p_check_out date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  t public.unit_types;
  quote jsonb;
  free_units integer;
begin
  select * into t from public.unit_types where id = p_unit_type_id;
  if not found
     or t.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(t.property_id)
     or not (private.has_permission('bookings.view') or private.has_permission('bookings.create')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform private.release_expired_holds(t.organization_id);
  quote := private.stay_quote(t.id, p_check_in, p_check_out);
  select count(*) into free_units from public.units u
   where u.unit_type_id = t.id and u.archived_at is null and u.status = 'active'
     and not exists (select 1 from public.unit_occupancy o
                      where o.unit_id = u.id and o.active and o.stay && daterange(p_check_in, p_check_out, '[)'));
  return quote || jsonb_build_object('free_units', free_units, 'max_guests', t.max_guests);
end $$;

create or replace function public.create_booking(
  p_unit_type_id uuid,
  p_check_in date,
  p_check_out date,
  p_guests integer,
  p_guest_name text,
  p_guest_phone text,
  p_guest_email text default null,
  p_notes text default null,
  p_unit_id uuid default null,
  p_total_minor bigint default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t public.unit_types;
  tz text;
  span daterange;
  quote jsonb;
  chosen uuid;
  guest uuid;
  booking uuid;
  booking_code text;
  total bigint;
  attempts integer := 0;
begin
  -- Serialize bookings of the same type so two people cannot pick the same unit.
  select * into t from public.unit_types where id = p_unit_type_id for update;
  if not found
     or t.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(t.property_id)
     or not private.has_permission('bookings.create') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if t.archived_at is not null or t.status <> 'active' then
    raise exception 'unit_not_available' using errcode = 'P0001';
  end if;

  perform private.release_expired_holds(t.organization_id);
  select p.timezone into tz from public.properties p where p.id = t.property_id;
  span := private.check_stay_dates(p_check_in, p_check_out);
  if p_check_in < (now() at time zone tz)::date then
    raise exception 'check_in_in_past' using errcode = 'P0001';
  end if;
  if p_guests is null or p_guests < 1 or p_guests > t.max_guests then
    raise exception 'too_many_guests' using errcode = 'P0001';
  end if;
  if p_guest_name is null or length(btrim(p_guest_name)) not between 1 and 120
     or p_guest_phone is null or length(btrim(p_guest_phone)) not between 3 and 40 then
    raise exception 'invalid_guest' using errcode = 'P0001';
  end if;

  quote := private.stay_quote(t.id, p_check_in, p_check_out);
  if (p_check_out - p_check_in) < (quote ->> 'min_nights')::integer then
    raise exception 'min_nights:%', quote ->> 'min_nights' using errcode = 'P0001';
  end if;
  total := coalesce(p_total_minor, (quote ->> 'total_minor')::bigint);
  if total < 0 then
    raise exception 'invalid_total' using errcode = 'P0001';
  end if;

  -- One continuous unit for the whole stay (ADR 0005): never split across slots.
  if p_unit_id is not null then
    select u.id into chosen from public.units u
     where u.id = p_unit_id and u.unit_type_id = t.id and u.archived_at is null and u.status = 'active';
    if chosen is null then
      raise exception 'unit_not_available' using errcode = 'P0001';
    end if;
  else
    select u.id into chosen from public.units u
     where u.unit_type_id = t.id and u.archived_at is null and u.status = 'active'
       and not exists (select 1 from public.unit_occupancy o
                        where o.unit_id = u.id and o.active and o.stay && span)
     order by u.sort_order, u.name
     limit 1;
    if chosen is null then
      raise exception 'no_availability' using errcode = 'P0001';
    end if;
  end if;

  insert into public.guests (organization_id, full_name, phone, email)
  values (t.organization_id, btrim(p_guest_name), btrim(p_guest_phone), nullif(lower(btrim(p_guest_email)), ''))
  returning id into guest;

  loop
    attempts := attempts + 1;
    booking_code := private.new_booking_code();
    exit when not exists (select 1 from public.bookings b
                           where b.organization_id = t.organization_id and b.code = booking_code);
    if attempts > 20 then raise exception 'code_generation_failed'; end if;
  end loop;

  insert into public.bookings (organization_id, property_id, unit_type_id, unit_id, guest_id, code, check_in, check_out,
                               guests_count, total_minor, currency, price_adjusted, notes, created_by)
  values (t.organization_id, t.property_id, t.id, chosen, guest, booking_code, p_check_in, p_check_out,
          p_guests, total, (quote ->> 'currency')::char(3),
          total <> (quote ->> 'total_minor')::bigint, nullif(btrim(p_notes), ''), (select auth.uid()))
  returning id into booking;

  insert into public.booking_nights (organization_id, property_id, booking_id, night, price_minor)
  select t.organization_id, t.property_id, booking, (n ->> 'date')::date, (n ->> 'price_minor')::bigint
    from jsonb_array_elements(quote -> 'nights') n;

  -- no_overlap rejects the insert if the unit was taken (another session, a block).
  insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind, booking_id, created_by)
  values (t.organization_id, t.property_id, chosen, span, 'booking', booking, (select auth.uid()));

  return booking;
end $$;

create or replace function public.cancel_booking(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_id for update;
  if not found
     or b.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(b.property_id)
     or not private.has_permission('bookings.cancel') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if b.status not in ('confirmed', 'pending_payment') then
    raise exception 'invalid_transition' using errcode = 'P0001';
  end if;
  update public.bookings
     set status = 'cancelled', cancelled_at = now(), cancel_reason = nullif(btrim(p_reason), '')
   where id = b.id;
  update public.unit_occupancy set active = false, released_at = now()
   where booking_id = b.id and active;
end $$;

-- ------------------------------------------------------------ panel: confirm a transfer
create or replace function public.confirm_transfer_payment(
  p_booking_id uuid, p_amount_minor bigint, p_reference text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  new_id uuid;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found
     or b.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(b.property_id)
     or not private.has_permission('payments.record') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if b.status = 'cancelled' and b.cancel_reason = 'hold_expired' then
    raise exception 'hold_expired' using errcode = 'P0001';
  end if;
  -- Still holding the dates (even past the time) is enough: the receipt is in hand.
  if b.status <> 'pending_payment' or b.pay_method is distinct from 'transfer' then
    raise exception 'invalid_transition' using errcode = 'P0001';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 or p_amount_minor > b.total_minor then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  insert into public.payments (organization_id, property_id, booking_id, kind, amount_minor, currency, method,
                               reference, recorded_by)
  values (b.organization_id, b.property_id, b.id, 'payment', p_amount_minor, b.currency, 'transfer',
          nullif(btrim(p_reference), ''), (select auth.uid()))
  returning id into new_id;
  update public.bookings set status = 'confirmed', hold_expires_at = null where id = b.id;
  return new_id;
end $$;

-- ------------------------------------------------------------ public (guest) functions, no account
-- The site row for a subdomain, only if it is published and its organization and property are active.
create or replace function private.published_site(p_subdomain text)
returns public.property_sites language sql stable security definer set search_path = '' as $$
  select s.* from public.property_sites s
    join public.organizations o on o.id = s.organization_id
    join public.properties p on p.id = s.property_id
   where s.subdomain = lower(btrim(p_subdomain)) and s.published
     and o.status = 'active' and p.status = 'active' and p.archived_at is null
$$;

-- Amount to charge now for a quote, from the organization's settings and the property's deposit.
create or replace function private.amount_due_now(p_org uuid, p_property uuid, p_total bigint)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  mode text;
  pct integer;
begin
  select coalesce((select s.charge_mode from public.payment_settings s where s.organization_id = p_org), 'deposit')
    into mode;
  if mode = 'full' then return p_total; end if;
  select p.deposit_percent into pct from public.properties p where p.id = p_property;
  return (p_total * coalesce(pct, 0) + 99) / 100;
end $$;

create or replace function public.site_content(p_subdomain text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s public.property_sites;
  prop public.properties;
  st public.payment_settings;
  types jsonb;
  has_mp boolean;
begin
  s := private.published_site(p_subdomain);
  if s.id is null then
    raise exception 'site_not_found' using errcode = 'P0001';
  end if;
  select * into prop from public.properties where id = s.property_id;
  select * into st from public.payment_settings where organization_id = s.organization_id;
  select exists (select 1 from public.payment_accounts a where a.organization_id = s.organization_id) into has_mp;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'name', t.name, 'description', t.description, 'kind', t.kind, 'max_guests', t.max_guests,
           'bedrooms', t.bedrooms, 'amenities', t.amenities,
           'from_price_minor', (select r.price_minor from public.rates r where r.unit_type_id = t.id and r.period is null))
           order by t.sort_order, t.name), '[]'::jsonb)
    into types
    from public.unit_types t
   where t.property_id = s.property_id and t.archived_at is null and t.status = 'active';

  return jsonb_build_object(
    'property', jsonb_build_object('name', prop.name, 'currency', prop.currency, 'timezone', prop.timezone),
    'template', s.template,
    'content', s.content,
    'unit_types', types,
    'payment', jsonb_build_object(
      'mercadopago', has_mp and coalesce(st.accept_mercadopago, true),
      'transfer', coalesce(st.accept_transfer, false),
      'charge_mode', coalesce(st.charge_mode, 'deposit'),
      'deposit_percent', prop.deposit_percent));
end $$;

create or replace function public.site_quote(
  p_subdomain text, p_unit_type_id uuid, p_check_in date, p_check_out date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.property_sites;
  t public.unit_types;
  tz text;
  quote jsonb;
  free_units integer;
  due bigint;
begin
  s := private.published_site(p_subdomain);
  if s.id is null then
    raise exception 'site_not_found' using errcode = 'P0001';
  end if;
  select * into t from public.unit_types
   where id = p_unit_type_id and property_id = s.property_id and organization_id = s.organization_id
     and archived_at is null and status = 'active';
  if not found then
    raise exception 'unit_not_available' using errcode = 'P0001';
  end if;
  select p.timezone into tz from public.properties p where p.id = s.property_id;
  perform private.check_stay_dates(p_check_in, p_check_out);
  if p_check_in < (now() at time zone tz)::date then
    raise exception 'check_in_in_past' using errcode = 'P0001';
  end if;
  perform private.release_expired_holds(s.organization_id);
  quote := private.stay_quote(t.id, p_check_in, p_check_out);
  select count(*) into free_units from public.units u
   where u.unit_type_id = t.id and u.archived_at is null and u.status = 'active'
     and not exists (select 1 from public.unit_occupancy o
                      where o.unit_id = u.id and o.active and o.stay && daterange(p_check_in, p_check_out, '[)'));
  due := private.amount_due_now(s.organization_id, s.property_id, (quote ->> 'total_minor')::bigint);
  return jsonb_build_object('nights', quote -> 'nights', 'total_minor', quote -> 'total_minor',
                            'currency', quote -> 'currency', 'min_nights', quote -> 'min_nights',
                            'free_units', free_units, 'max_guests', t.max_guests, 'due_now_minor', due);
end $$;

-- Creates a booking that holds the dates until it is paid. Mercado Pago holds 30 minutes;
-- a transfer holds as long as the organization chose (default 24 hours).
create or replace function public.site_create_booking(
  p_subdomain text, p_unit_type_id uuid, p_check_in date, p_check_out date, p_guests integer,
  p_guest_name text, p_guest_phone text, p_guest_email text, p_method text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s public.property_sites;
  t public.unit_types;
  prop public.properties;
  st public.payment_settings;
  span daterange;
  quote jsonb;
  chosen uuid;
  guest uuid;
  booking uuid;
  booking_code text;
  total bigint;
  due bigint;
  hold timestamptz;
  guest_phone text := btrim(p_guest_phone);
  attempts integer := 0;
begin
  s := private.published_site(p_subdomain);
  if s.id is null then
    raise exception 'site_not_found' using errcode = 'P0001';
  end if;
  if p_method not in ('mercadopago', 'transfer') then
    raise exception 'invalid_method' using errcode = 'P0001';
  end if;

  select * into t from public.unit_types
   where id = p_unit_type_id and property_id = s.property_id and organization_id = s.organization_id
   for update;
  if not found or t.archived_at is not null or t.status <> 'active' then
    raise exception 'unit_not_available' using errcode = 'P0001';
  end if;
  select * into prop from public.properties where id = s.property_id;
  select * into st from public.payment_settings where organization_id = s.organization_id;

  if p_method = 'transfer' and not coalesce(st.accept_transfer, false) then
    raise exception 'method_not_accepted' using errcode = 'P0001';
  end if;
  if p_method = 'mercadopago' and not (
       coalesce(st.accept_mercadopago, true)
       and exists (select 1 from public.payment_accounts a where a.organization_id = s.organization_id)) then
    raise exception 'method_not_accepted' using errcode = 'P0001';
  end if;

  span := private.check_stay_dates(p_check_in, p_check_out);
  if p_check_in < (now() at time zone prop.timezone)::date then
    raise exception 'check_in_in_past' using errcode = 'P0001';
  end if;
  if p_guests is null or p_guests < 1 or p_guests > t.max_guests then
    raise exception 'too_many_guests' using errcode = 'P0001';
  end if;
  if p_guest_name is null or length(btrim(p_guest_name)) not between 1 and 120
     or guest_phone is null or length(guest_phone) not between 3 and 40
     or (nullif(btrim(p_guest_email), '') is not null
         and lower(btrim(p_guest_email)) !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'invalid_guest' using errcode = 'P0001';
  end if;

  perform private.release_expired_holds(s.organization_id);

  -- Limits against someone holding many dates without paying.
  if (select count(*) from public.bookings b join public.guests g on g.id = b.guest_id
       where b.organization_id = s.organization_id and b.status = 'pending_payment' and g.phone = guest_phone) >= 2 then
    raise exception 'too_many_holds' using errcode = 'P0001';
  end if;
  if (select count(*) from public.bookings b
       where b.organization_id = s.organization_id and b.status = 'pending_payment') >= 200 then
    raise exception 'site_busy' using errcode = 'P0001';
  end if;

  quote := private.stay_quote(t.id, p_check_in, p_check_out);
  if (p_check_out - p_check_in) < (quote ->> 'min_nights')::integer then
    raise exception 'min_nights:%', quote ->> 'min_nights' using errcode = 'P0001';
  end if;
  total := (quote ->> 'total_minor')::bigint;
  due := private.amount_due_now(s.organization_id, s.property_id, total);
  if due <= 0 then
    raise exception 'no_deposit_configured' using errcode = 'P0001';
  end if;

  select u.id into chosen from public.units u
   where u.unit_type_id = t.id and u.archived_at is null and u.status = 'active'
     and not exists (select 1 from public.unit_occupancy o where o.unit_id = u.id and o.active and o.stay && span)
   order by u.sort_order, u.name
   limit 1;
  if chosen is null then
    raise exception 'no_availability' using errcode = 'P0001';
  end if;

  hold := now() + case when p_method = 'transfer'
                       then make_interval(hours => coalesce(st.transfer_hold_hours, 24))
                       else interval '30 minutes' end;

  insert into public.guests (organization_id, full_name, phone, email)
  values (s.organization_id, btrim(p_guest_name), guest_phone, nullif(lower(btrim(p_guest_email)), ''))
  returning id into guest;

  loop
    attempts := attempts + 1;
    booking_code := private.new_booking_code();
    exit when not exists (select 1 from public.bookings b
                           where b.organization_id = s.organization_id and b.code = booking_code);
    if attempts > 20 then raise exception 'code_generation_failed'; end if;
  end loop;

  insert into public.bookings (organization_id, property_id, unit_type_id, unit_id, guest_id, code, check_in, check_out,
                               guests_count, status, total_minor, currency, source, pay_method, hold_expires_at)
  values (s.organization_id, s.property_id, t.id, chosen, guest, booking_code, p_check_in, p_check_out,
          p_guests, 'pending_payment', total, (quote ->> 'currency')::char(3), 'site', p_method, hold)
  returning id into booking;

  insert into public.booking_nights (organization_id, property_id, booking_id, night, price_minor)
  select s.organization_id, s.property_id, booking, (n ->> 'date')::date, (n ->> 'price_minor')::bigint
    from jsonb_array_elements(quote -> 'nights') n;

  insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind, booking_id)
  values (s.organization_id, s.property_id, chosen, span, 'booking', booking);

  return jsonb_build_object(
    'booking_id', booking, 'code', booking_code, 'method', p_method, 'hold_expires_at', hold,
    'total_minor', total, 'due_now_minor', due, 'currency', quote ->> 'currency',
    'property_name', prop.name, 'unit_type_name', t.name, 'check_in', p_check_in, 'check_out', p_check_out,
    'guests', p_guests,
    'transfer', case when p_method = 'transfer'
                     then jsonb_build_object('alias', st.transfer_alias, 'whatsapp', st.whatsapp_phone) end);
end $$;

-- ------------------------------------------------------------ grants
revoke all on function public.save_payment_settings(boolean, boolean, text, text, text, integer) from public, anon;
revoke all on function public.confirm_transfer_payment(uuid, bigint, text) from public, anon;
revoke all on function public.quote_stay(uuid, date, date) from public, anon;
revoke all on function public.create_booking(uuid, date, date, integer, text, text, text, text, uuid, bigint) from public, anon;
revoke all on function public.cancel_booking(uuid, text) from public, anon;
revoke all on function public.expire_held_bookings() from public, anon, authenticated;
revoke all on function public.site_content(text) from public;
revoke all on function public.site_quote(text, uuid, date, date) from public;
revoke all on function public.site_create_booking(text, uuid, date, date, integer, text, text, text, text) from public;

grant execute on function public.save_payment_settings(boolean, boolean, text, text, text, integer) to authenticated;
grant execute on function public.confirm_transfer_payment(uuid, bigint, text) to authenticated;
grant execute on function public.quote_stay(uuid, date, date) to authenticated;
grant execute on function public.create_booking(uuid, date, date, integer, text, text, text, text, uuid, bigint) to authenticated;
grant execute on function public.cancel_booking(uuid, text) to authenticated;
grant execute on function public.expire_held_bookings() to service_role;
-- Intentionally callable without an account: they return only what the public page shows (ADR 0019).
grant execute on function public.site_content(text) to anon, authenticated;
grant execute on function public.site_quote(text, uuid, date, date) to anon, authenticated;
grant execute on function public.site_create_booking(text, uuid, date, date, integer, text, text, text, text) to anon, authenticated;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
