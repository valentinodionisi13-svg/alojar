-- Phase 2: accommodations. Unit types, units, rates and availability blocks.
-- Individual and pooled inventory share one engine (ADR 0004, 0005): a pooled quota of N
-- is N slot rows in `units`. Only the functions below write to `unit_occupancy`.

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;

-- -------------------------------------------------------------- unit types

create table public.unit_types (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  property_id     uuid not null,
  name            text not null check (length(btrim(name)) between 1 and 80),
  description     text check (description is null or length(description) <= 2000),
  kind            text not null check (kind in ('individual', 'pooled')),
  max_guests      integer not null default 2 check (max_guests between 1 and 50),
  bedrooms        integer not null default 1 check (bedrooms between 0 and 50),
  amenities       text[] not null default '{}' check (cardinality(amenities) <= 40),
  sort_order      integer not null default 0,
  status          text not null default 'active' check (status in ('active', 'inactive')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  archived_at     timestamptz,
  unique (organization_id, id),
  unique (organization_id, property_id, id),
  foreign key (organization_id, property_id)
    references public.properties (organization_id, id) on delete cascade
);
create index unit_types_org_property_idx on public.unit_types (organization_id, property_id);

-- ------------------------------------------------------------------- units

-- Individual types: one row per physical unit. Pooled types: one row per slot of the quota.
create table public.units (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  property_id     uuid not null,
  unit_type_id    uuid not null,
  name            text not null check (length(btrim(name)) between 1 and 80),
  is_slot         boolean not null default false,
  sort_order      integer not null default 0,
  status          text not null default 'active' check (status in ('active', 'inactive')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  archived_at     timestamptz,
  unique (organization_id, id),
  unique (organization_id, property_id, id),
  foreign key (organization_id, property_id, unit_type_id)
    references public.unit_types (organization_id, property_id, id) on delete cascade
);
create index units_org_property_idx on public.units (organization_id, property_id);
create index units_type_idx on public.units (organization_id, property_id, unit_type_id);
create unique index units_name_idx on public.units (unit_type_id, lower(name)) where archived_at is null;

-- ------------------------------------------------------------------- rates

-- One base rate per unit type (period is null) plus optional seasons that override it.
-- Prices are integers in minor units; the currency is the property's currency.
create table public.rates (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  property_id     uuid not null,
  unit_type_id    uuid not null,
  name            text not null check (length(btrim(name)) between 1 and 80),
  period          daterange,
  price_minor     bigint not null check (price_minor >= 0),
  currency        char(3) not null default 'ARS' check (currency ~ '^[A-Z]{3}$'),
  min_nights      integer not null default 1 check (min_nights between 1 and 365),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, property_id, unit_type_id)
    references public.unit_types (organization_id, property_id, id) on delete cascade,
  check (period is null
         or (not isempty(period) and lower_inc(period) and not upper_inc(period)
             and not lower_inf(period) and not upper_inf(period))),
  constraint rates_no_overlap exclude using gist (unit_type_id with =, period with &&)
);
create index rates_type_idx on public.rates (organization_id, property_id, unit_type_id);
create unique index rates_one_base_idx on public.rates (unit_type_id) where period is null;

-- --------------------------------------------------------------- occupancy

-- Blocks, bookings and holds in one table. The exclusion constraint makes overbooking
-- impossible whatever the application does. Never changed without an ADR.
create table public.unit_occupancy (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  property_id     uuid not null,
  unit_id         uuid not null,
  stay            daterange not null,
  kind            text not null check (kind in ('block', 'booking', 'hold')),
  reason          text check (reason is null or length(reason) <= 200),
  booking_id      uuid,
  hold_expires_at timestamptz,
  active          boolean not null default true,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  released_at     timestamptz,
  foreign key (organization_id, property_id, unit_id)
    references public.units (organization_id, property_id, id) on delete cascade,
  check (not isempty(stay) and lower_inc(stay) and not upper_inc(stay)
         and not lower_inf(stay) and not upper_inf(stay)),
  constraint no_overlap exclude using gist (unit_id with =, stay with &&) where (active)
);
create index unit_occupancy_org_property_idx on public.unit_occupancy (organization_id, property_id);
create index unit_occupancy_unit_idx on public.unit_occupancy (organization_id, property_id, unit_id);
create index unit_occupancy_created_by_idx on public.unit_occupancy (created_by);

-- ---------------------------------------------------------------- triggers

create or replace function private.unit_type_is_individual(tid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.unit_types t where t.id = tid and t.kind = 'individual')
$$;

-- is_slot always follows the type; the client never decides it.
create or replace function private.units_set_slot()
returns trigger language plpgsql security definer set search_path = '' as $$
declare type_kind text;
begin
  select t.kind into type_kind from public.unit_types t where t.id = new.unit_type_id;
  new.is_slot := (type_kind = 'pooled');
  return new;
end $$;

-- The kind of a unit type never changes: it would turn units into slots (or back).
create or replace function private.guard_unit_type()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind <> old.kind then
    raise exception 'unit_type_kind_is_immutable' using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function private.rate_set_currency()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select p.currency into new.currency from public.properties p where p.id = new.property_id;
  return new;
end $$;

create or replace function private.enforce_unit_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  max_allowed integer;
  current_count integer;
begin
  if tg_op = 'UPDATE' and not (old.archived_at is not null and new.archived_at is null) then
    return new;
  end if;
  perform 1 from public.organizations o where o.id = new.organization_id for update;
  max_allowed := private.plan_limit(new.organization_id, 'max_units');
  if max_allowed is null then return new; end if;
  select count(*) into current_count from public.units u
   where u.organization_id = new.organization_id and u.archived_at is null and u.id <> new.id;
  if current_count >= max_allowed then
    raise exception 'plan_limit_reached:max_units' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger unit_types_set_updated_at before update on public.unit_types
  for each row execute function private.set_updated_at();
create trigger units_set_updated_at before update on public.units
  for each row execute function private.set_updated_at();
create trigger rates_set_updated_at before update on public.rates
  for each row execute function private.set_updated_at();

create trigger unit_types_guard before update on public.unit_types
  for each row execute function private.guard_unit_type();
create trigger units_set_slot before insert or update of unit_type_id on public.units
  for each row execute function private.units_set_slot();
create trigger units_enforce_limit before insert or update on public.units
  for each row execute function private.enforce_unit_limit();
create trigger rates_set_currency before insert or update of property_id on public.rates
  for each row execute function private.rate_set_currency();

create trigger audit_unit_types after insert or update or delete on public.unit_types
  for each row execute function private.audit_row_change();
create trigger audit_units after insert or update or delete on public.units
  for each row execute function private.audit_row_change();
create trigger audit_rates after insert or update or delete on public.rates
  for each row execute function private.audit_row_change();
create trigger audit_unit_occupancy after insert or update on public.unit_occupancy
  for each row execute function private.audit_row_change();

-- --------------------------------------------------------------------- RLS

alter table public.unit_types     enable row level security;
alter table public.units          enable row level security;
alter table public.rates          enable row level security;
alter table public.unit_occupancy enable row level security;

-- Unit types: no delete (archived). kind is chosen at creation and never changes.
grant select,
      insert (organization_id, property_id, name, description, kind, max_guests, bedrooms, amenities, sort_order),
      update (name, description, max_guests, bedrooms, amenities, sort_order, status, archived_at)
  on public.unit_types to authenticated;

create policy unit_types_select on public.unit_types for select to authenticated
  using (organization_id = (select private.current_org_id()) and private.property_in_scope(property_id));
create policy unit_types_insert on public.unit_types for insert to authenticated
  with check (organization_id = (select private.current_org_id())
              and private.property_in_scope(property_id)
              and (select private.has_permission('units.manage'))
              and (select private.org_is_writable()));
create policy unit_types_update on public.unit_types for update to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(property_id)
         and (select private.has_permission('units.manage'))
         and (select private.org_is_writable()))
  with check (organization_id = (select private.current_org_id()));

-- Units: only individual units are written directly. Slots of a pooled type exist
-- only through set_pooled_quota().
grant select,
      insert (organization_id, property_id, unit_type_id, name, sort_order),
      update (name, sort_order, status, archived_at)
  on public.units to authenticated;

create policy units_select on public.units for select to authenticated
  using (organization_id = (select private.current_org_id()) and private.property_in_scope(property_id));
create policy units_insert on public.units for insert to authenticated
  with check (organization_id = (select private.current_org_id())
              and private.property_in_scope(property_id)
              and (select private.has_permission('units.manage'))
              and (select private.org_is_writable())
              and private.unit_type_is_individual(unit_type_id));
create policy units_update on public.units for update to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(property_id)
         and not is_slot
         and (select private.has_permission('units.manage'))
         and (select private.org_is_writable()))
  with check (organization_id = (select private.current_org_id()));

-- Rates.
grant select,
      insert (organization_id, property_id, unit_type_id, name, period, price_minor, min_nights),
      update (name, period, price_minor, min_nights),
      delete
  on public.rates to authenticated;

create policy rates_select on public.rates for select to authenticated
  using (organization_id = (select private.current_org_id()) and private.property_in_scope(property_id));
create policy rates_insert on public.rates for insert to authenticated
  with check (organization_id = (select private.current_org_id())
              and private.property_in_scope(property_id)
              and (select private.has_permission('rates.manage'))
              and (select private.org_is_writable()));
create policy rates_update on public.rates for update to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(property_id)
         and (select private.has_permission('rates.manage'))
         and (select private.org_is_writable()))
  with check (organization_id = (select private.current_org_id()));
create policy rates_delete on public.rates for delete to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(property_id)
         and period is not null
         and (select private.has_permission('rates.manage'))
         and (select private.org_is_writable()));

-- Occupancy: read only. Every write goes through the availability functions below.
grant select on public.unit_occupancy to authenticated;
create policy unit_occupancy_select on public.unit_occupancy for select to authenticated
  using (organization_id = (select private.current_org_id()) and private.property_in_scope(property_id));

-- --------------------------------------------------- availability functions

create or replace function private.check_stay_dates(check_in date, check_out date)
returns daterange language plpgsql immutable set search_path = '' as $$
begin
  if check_in is null or check_out is null or check_out <= check_in then
    raise exception 'invalid_dates' using errcode = 'P0001';
  end if;
  if check_out - check_in > 366 then
    raise exception 'stay_too_long' using errcode = 'P0001';
  end if;
  return daterange(check_in, check_out, '[)');
end $$;

-- Blocks one unit for [check_in, check_out). Overlaps are rejected by no_overlap.
create or replace function public.create_availability_block(
  p_unit_id uuid, p_check_in date, p_check_out date, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  u public.units;
  new_id uuid;
begin
  select * into u from public.units where id = p_unit_id;
  if not found
     or u.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(u.property_id)
     or not private.has_permission('availability.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if u.archived_at is not null or u.status <> 'active' then
    raise exception 'unit_not_available' using errcode = 'P0001';
  end if;
  insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind, reason, created_by)
  values (u.organization_id, u.property_id, u.id, private.check_stay_dates(p_check_in, p_check_out),
          'block', nullif(btrim(p_reason), ''), (select auth.uid()))
  returning id into new_id;
  return new_id;
end $$;

-- Blocks `p_quantity` free slots of a pooled type, all for the same continuous dates.
create or replace function public.create_pooled_block(
  p_unit_type_id uuid, p_check_in date, p_check_out date, p_quantity integer, p_reason text default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  t public.unit_types;
  span daterange;
  picked uuid[];
begin
  select * into t from public.unit_types where id = p_unit_type_id for update;
  if not found
     or t.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(t.property_id)
     or not private.has_permission('availability.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if t.kind <> 'pooled' or t.archived_at is not null or t.status <> 'active' then
    raise exception 'unit_not_available' using errcode = 'P0001';
  end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 500 then
    raise exception 'invalid_quantity' using errcode = 'P0001';
  end if;
  span := private.check_stay_dates(p_check_in, p_check_out);

  select array_agg(s.id) into picked from (
    select u.id from public.units u
     where u.unit_type_id = t.id and u.archived_at is null and u.status = 'active'
       and not exists (select 1 from public.unit_occupancy o
                        where o.unit_id = u.id and o.active and o.stay && span)
     order by u.sort_order, u.name
     limit p_quantity
  ) s;
  if coalesce(cardinality(picked), 0) < p_quantity then
    raise exception 'not_enough_availability' using errcode = 'P0001';
  end if;

  insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind, reason, created_by)
  select t.organization_id, t.property_id, id, span, 'block', nullif(btrim(p_reason), ''), (select auth.uid())
    from unnest(picked) as id;
  return p_quantity;
end $$;

create or replace function public.release_availability_block(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.unit_occupancy;
begin
  select * into o from public.unit_occupancy where id = p_id for update;
  if not found
     or o.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(o.property_id)
     or not private.has_permission('availability.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if o.kind <> 'block' or not o.active then
    raise exception 'not_a_block' using errcode = 'P0001';
  end if;
  update public.unit_occupancy set active = false, released_at = now() where id = o.id;
end $$;

-- Sets the quota of a pooled type: creates slots or archives free ones.
create or replace function public.set_pooled_quota(p_unit_type_id uuid, p_quota integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  t public.unit_types;
  current_slots integer;
  surplus uuid[];
  next_number integer;
begin
  select * into t from public.unit_types where id = p_unit_type_id for update;
  if not found
     or t.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(t.property_id)
     or not private.has_permission('units.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if t.kind <> 'pooled' then
    raise exception 'unit_type_not_pooled' using errcode = 'P0001';
  end if;
  if p_quota is null or p_quota < 0 or p_quota > 500 then
    raise exception 'invalid_quantity' using errcode = 'P0001';
  end if;

  select count(*) into current_slots from public.units u
   where u.unit_type_id = t.id and u.archived_at is null;

  if p_quota > current_slots then
    select coalesce(max(u.sort_order), 0) into next_number from public.units u where u.unit_type_id = t.id;
    insert into public.units (organization_id, property_id, unit_type_id, name, sort_order)
    select t.organization_id, t.property_id, t.id, 'Slot ' || (next_number + g), next_number + g
      from generate_series(1, p_quota - current_slots) g;
  elsif p_quota < current_slots then
    -- Only slots without active or future occupancy can go.
    select array_agg(s.id) into surplus from (
      select u.id from public.units u
       where u.unit_type_id = t.id and u.archived_at is null
         and not exists (select 1 from public.unit_occupancy o
                          where o.unit_id = u.id and o.active and upper(o.stay) > current_date)
       order by u.sort_order desc, u.name desc
       limit current_slots - p_quota
    ) s;
    if coalesce(cardinality(surplus), 0) < current_slots - p_quota then
      raise exception 'quota_in_use' using errcode = 'P0001';
    end if;
    update public.units set archived_at = now() where id = any (surplus);
  end if;
  return p_quota;
end $$;

revoke all on function public.create_availability_block(uuid, date, date, text) from public, anon;
revoke all on function public.create_pooled_block(uuid, date, date, integer, text) from public, anon;
revoke all on function public.release_availability_block(uuid) from public, anon;
revoke all on function public.set_pooled_quota(uuid, integer) from public, anon;
grant execute on function public.create_availability_block(uuid, date, date, text) to authenticated;
grant execute on function public.create_pooled_block(uuid, date, date, integer, text) to authenticated;
grant execute on function public.release_availability_block(uuid) to authenticated;
grant execute on function public.set_pooled_quota(uuid, integer) to authenticated;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
