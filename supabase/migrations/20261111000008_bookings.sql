-- Phase 3: booking engine. Guests, bookings, nightly price breakdown and the functions
-- that create, check in/out and cancel a booking. Availability is decided by the
-- no_overlap constraint on unit_occupancy (ADR 0004); these functions only choose a unit.

-- ------------------------------------------------------------------ guests

-- Guest identity lives apart from panel users (rule 14). No account is needed to book.
create table public.guests (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  full_name       text not null check (length(btrim(full_name)) between 1 and 120),
  phone           text not null check (length(btrim(phone)) between 3 and 40),
  email           text check (email is null or (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, id)
);
create index guests_org_idx on public.guests (organization_id);

-- ---------------------------------------------------------------- bookings

create table public.bookings (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  property_id     uuid not null,
  unit_type_id    uuid not null,
  unit_id         uuid not null,
  guest_id        uuid not null,
  code            text not null check (code ~ '^[A-Z0-9]{6}$'),
  check_in        date not null,
  check_out       date not null,
  guests_count    integer not null check (guests_count between 1 and 50),
  status          text not null default 'confirmed'
                    check (status in ('confirmed', 'checked_in', 'checked_out', 'cancelled')),
  total_minor     bigint not null check (total_minor >= 0),
  currency        char(3) not null check (currency ~ '^[A-Z]{3}$'),
  price_adjusted  boolean not null default false,
  notes           text check (notes is null or length(notes) <= 1000),
  cancel_reason   text check (cancel_reason is null or length(cancel_reason) <= 200),
  cancelled_at    timestamptz,
  checked_in_at   timestamptz,
  checked_out_at  timestamptz,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, property_id, id),
  unique (organization_id, code),
  check (check_out > check_in),
  foreign key (organization_id, property_id, unit_type_id)
    references public.unit_types (organization_id, property_id, id),
  foreign key (organization_id, property_id, unit_id)
    references public.units (organization_id, property_id, id),
  foreign key (organization_id, guest_id)
    references public.guests (organization_id, id)
);
create index bookings_org_property_idx on public.bookings (organization_id, property_id);
create index bookings_property_dates_idx on public.bookings (property_id, check_in, check_out);
create index bookings_unit_type_idx on public.bookings (organization_id, property_id, unit_type_id);
create index bookings_unit_idx on public.bookings (organization_id, property_id, unit_id);
create index bookings_guest_idx on public.bookings (organization_id, guest_id);
create index bookings_created_by_idx on public.bookings (created_by);

-- Price of each night, kept so the total can always be explained.
create table public.booking_nights (
  organization_id uuid not null,
  property_id     uuid not null,
  booking_id      uuid not null,
  night           date not null,
  price_minor     bigint not null check (price_minor >= 0),
  primary key (booking_id, night),
  foreign key (organization_id, property_id, booking_id)
    references public.bookings (organization_id, property_id, id) on delete cascade
);
create index booking_nights_org_property_idx on public.booking_nights (organization_id, property_id, booking_id);

alter table public.unit_occupancy
  add constraint unit_occupancy_booking_fk foreign key (booking_id) references public.bookings (id) on delete restrict;
create index unit_occupancy_booking_idx on public.unit_occupancy (booking_id);

-- ---------------------------------------------------------------- triggers

create trigger guests_set_updated_at before update on public.guests
  for each row execute function private.set_updated_at();
create trigger bookings_set_updated_at before update on public.bookings
  for each row execute function private.set_updated_at();

-- Guest phone numbers never reach the audit log.
create or replace function private.audit_row_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  ref jsonb := coalesce(row_new, row_old);
  redacted constant text[] := array['contact_name', 'contact_email', 'email', 'full_name', 'phone',
                                    'token_hash', 'notes', 'reference'];
  actor uuid := (select auth.uid());
  org uuid;
begin
  org := case when tg_table_name = 'organizations' then (ref ->> 'id')::uuid
              else nullif(ref ->> 'organization_id', '')::uuid end;
  insert into public.audit_log (actor_user_id, actor_type, organization_id, action, entity_type, entity_id, metadata)
  values (
    actor,
    case when actor is null then 'system'
         when exists (select 1 from public.platform_owner po where po.user_id = actor) then 'platform_owner'
         else 'member' end,
    org,
    lower(tg_op),
    tg_table_name,
    coalesce(ref ->> 'id', ref ->> 'membership_id', ref ->> 'role_id', ref ->> 'plan_id', ref ->> 'user_id'),
    jsonb_strip_nulls(jsonb_build_object(
      'new', row_new - redacted,
      'old', row_old - redacted
    ))
  );
  return coalesce(new, old);
end $$;

create trigger audit_guests after insert or update or delete on public.guests
  for each row execute function private.audit_row_change();
create trigger audit_bookings after insert or update on public.bookings
  for each row execute function private.audit_row_change();

-- A unit with a live booking or block ahead cannot be removed.
create or replace function private.guard_unit_archive()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.archived_at is null and new.archived_at is not null
     and exists (select 1 from public.unit_occupancy o
                  where o.unit_id = new.id and o.active and upper(o.stay) > current_date) then
    raise exception 'unit_in_use' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger units_guard_archive before update of archived_at on public.units
  for each row execute function private.guard_unit_archive();

-- --------------------------------------------------------------------- RLS

alter table public.guests         enable row level security;
alter table public.bookings       enable row level security;
alter table public.booking_nights enable row level security;

-- Guests: created only by create_booking(). Staff with booking access can read them.
grant select, update (full_name, phone, email) on public.guests to authenticated;
create policy guests_select on public.guests for select to authenticated
  using (organization_id = (select private.current_org_id())
         and ((select private.has_permission('guests.view')) or (select private.has_permission('bookings.view'))));
create policy guests_update on public.guests for update to authenticated
  using (organization_id = (select private.current_org_id())
         and (select private.has_permission('guests.manage'))
         and (select private.org_is_writable()))
  with check (organization_id = (select private.current_org_id()));

-- Bookings and their nights: read only. Every change goes through the functions below.
grant select on public.bookings, public.booking_nights to authenticated;
create policy bookings_select on public.bookings for select to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(property_id)
         and (select private.has_permission('bookings.view')));
create policy booking_nights_select on public.booking_nights for select to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(property_id)
         and (select private.has_permission('bookings.view')));

-- --------------------------------------------------------------- functions

create or replace function private.new_booking_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  hex text := replace(gen_random_uuid()::text, '-', '');
  code text := '';
begin
  for i in 0..5 loop
    code := code || substr(alphabet, (get_byte(decode(substr(hex, i * 2 + 1, 2), 'hex'), 0) % 32) + 1, 1);
  end loop;
  return code;
end $$;

-- Price of every night of a stay: the season that covers the night, else the base rate.
-- min_nights comes from the rate of the check-in night.
create or replace function private.stay_quote(p_unit_type_id uuid, p_check_in date, p_check_out date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  span daterange := private.check_stay_dates(p_check_in, p_check_out);
  base public.rates;
  entry_rate public.rates;
  nights jsonb;
  total bigint;
  currency_code char(3);
begin
  select * into base from public.rates r where r.unit_type_id = p_unit_type_id and r.period is null;
  if not found then
    raise exception 'no_rate' using errcode = 'P0001';
  end if;
  currency_code := base.currency;

  select r.* into entry_rate from public.rates r
   where r.unit_type_id = p_unit_type_id and r.period @> p_check_in;
  if not found then entry_rate := base; end if;

  select jsonb_agg(jsonb_build_object('date', n.night, 'price_minor', n.price) order by n.night),
         sum(n.price)
    into nights, total
  from (
    select d::date as night,
           coalesce((select r.price_minor from public.rates r
                      where r.unit_type_id = p_unit_type_id and r.period @> d::date), base.price_minor) as price
    from generate_series(p_check_in, p_check_out - 1, interval '1 day') d
  ) n;

  return jsonb_build_object('nights', nights, 'total_minor', total, 'currency', currency_code,
                            'min_nights', entry_rate.min_nights, 'span', span::text);
end $$;

-- What a stay would cost and how many units are free, for the booking screen.
create or replace function public.quote_stay(p_unit_type_id uuid, p_check_in date, p_check_out date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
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

create or replace function public.set_booking_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_id for update;
  if not found
     or b.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(b.property_id)
     or not private.has_permission('checkin.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if p_status = 'checked_in' and b.status = 'confirmed' then
    update public.bookings set status = 'checked_in', checked_in_at = now() where id = b.id;
  elsif p_status = 'checked_out' and b.status = 'checked_in' then
    update public.bookings set status = 'checked_out', checked_out_at = now() where id = b.id;
  else
    raise exception 'invalid_transition' using errcode = 'P0001';
  end if;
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
  if b.status <> 'confirmed' then
    raise exception 'invalid_transition' using errcode = 'P0001';
  end if;
  update public.bookings
     set status = 'cancelled', cancelled_at = now(), cancel_reason = nullif(btrim(p_reason), '')
   where id = b.id;
  update public.unit_occupancy set active = false, released_at = now()
   where booking_id = b.id and active;
end $$;

revoke all on function public.quote_stay(uuid, date, date) from public, anon;
revoke all on function public.create_booking(uuid, date, date, integer, text, text, text, text, uuid, bigint) from public, anon;
revoke all on function public.set_booking_status(uuid, text) from public, anon;
revoke all on function public.cancel_booking(uuid, text) from public, anon;
grant execute on function public.quote_stay(uuid, date, date) to authenticated;
grant execute on function public.create_booking(uuid, date, date, integer, text, text, text, text, uuid, bigint) to authenticated;
grant execute on function public.set_booking_status(uuid, text) to authenticated;
grant execute on function public.cancel_booking(uuid, text) to authenticated;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
