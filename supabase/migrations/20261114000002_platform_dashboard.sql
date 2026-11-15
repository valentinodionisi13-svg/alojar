-- Platform owner dashboard: counters and billing status per organization, plus manual
-- recording of the monthly payment the owner collects outside the platform.
--
-- Everything returned here is a counter, a plan or a billing date. No tenant content
-- (guests, bookings, names of guests, prices charged to guests) ever leaves these functions,
-- so the "no impersonation" rule of ADR 0009 holds. Every function re-checks the owner itself.

-- Billing state of one organization, derived from its subscription dates.
--   inactive: organization suspended or deactivated
--   trial:    subscription in trial
--   unpaid:   no payment recorded yet
--   paid:     current period covers today
--   overdue:  period ended, or subscription flagged past due / in grace
create or replace function private.payment_state(org_status text, sub_status text, period_end date)
returns text language sql stable set search_path = '' as $$
  select case
    when org_status <> 'active' or sub_status in ('suspended', 'cancelled') then 'inactive'
    when sub_status = 'trialing' then 'trial'
    when sub_status in ('past_due', 'grace') then 'overdue'
    when period_end is null then 'unpaid'
    when period_end >= current_date then 'paid'
    else 'overdue'
  end
$$;

-- Global numbers for the dashboard home.
create or replace function public.platform_dashboard()
returns table (
  organizations_active integer, organizations_suspended integer, organizations_deactivated integer,
  properties integer, units integer, users integer, sites_published integer, bookings_30d integer,
  paid integer, overdue integer, unpaid integer, trial integer,
  expected_monthly_minor bigint, collected_30d_minor bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform_owner();
  return query
  select
    (select count(*)::integer from public.organizations o where o.status = 'active'),
    (select count(*)::integer from public.organizations o where o.status = 'suspended'),
    (select count(*)::integer from public.organizations o where o.status = 'deactivated'),
    (select count(*)::integer from public.properties p
       join public.organizations o on o.id = p.organization_id
      where p.archived_at is null and o.status = 'active'),
    (select count(*)::integer from public.units u
       join public.organizations o on o.id = u.organization_id
      where u.archived_at is null and o.status = 'active'),
    (select count(*)::integer from public.memberships m
       join public.organizations o on o.id = m.organization_id
      where m.status = 'active' and o.status = 'active'),
    (select count(*)::integer from public.property_sites ps
       join public.organizations o on o.id = ps.organization_id
      where ps.published and o.status = 'active'),
    (select count(*)::integer from public.bookings b
      where b.created_at >= now() - interval '30 days' and b.status <> 'cancelled'),
    (select count(*)::integer from public.organizations o
       join public.subscriptions s on s.organization_id = o.id
      where private.payment_state(o.status, s.status, s.current_period_end) = 'paid'),
    (select count(*)::integer from public.organizations o
       join public.subscriptions s on s.organization_id = o.id
      where private.payment_state(o.status, s.status, s.current_period_end) = 'overdue'),
    (select count(*)::integer from public.organizations o
       join public.subscriptions s on s.organization_id = o.id
      where private.payment_state(o.status, s.status, s.current_period_end) = 'unpaid'),
    (select count(*)::integer from public.organizations o
       join public.subscriptions s on s.organization_id = o.id
      where private.payment_state(o.status, s.status, s.current_period_end) = 'trial'),
    -- What the active organizations should pay each month, in pesos (minor units).
    coalesce((select sum(pl.price_minor)::bigint from public.organizations o
       join public.subscriptions s on s.organization_id = o.id
       join public.plans pl on pl.id = s.plan_id
      where o.status = 'active' and s.status <> 'cancelled' and pl.currency = 'ARS'), 0),
    coalesce((select sum(sp.amount_minor)::bigint from public.subscription_payments sp
      where sp.paid_at >= current_date - 30 and sp.currency = 'ARS'), 0);
end $$;

-- One row per organization: plan, billing state, usage against limits, activity.
create or replace function public.platform_organizations_overview()
returns table (
  organization_id uuid, name text, org_status text,
  plan_name text, price_minor bigint, currency text,
  payment_state text, period_end date, last_payment_on date,
  properties integer, units integer, users integer,
  max_properties integer, max_units integer, max_users integer,
  sites_published integer, bookings_30d integer, last_activity timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform_owner();
  return query
  select
    o.id, o.name, o.status,
    pl.name, pl.price_minor::bigint, pl.currency::text,
    private.payment_state(o.status, s.status, s.current_period_end),
    s.current_period_end,
    (select max(sp.paid_at) from public.subscription_payments sp where sp.organization_id = o.id),
    (select count(*)::integer from public.properties p
      where p.organization_id = o.id and p.archived_at is null),
    (select count(*)::integer from public.units u
      where u.organization_id = o.id and u.archived_at is null),
    (select count(*)::integer from public.memberships m
      where m.organization_id = o.id and m.status = 'active'),
    private.plan_limit(o.id, 'max_properties'),
    private.plan_limit(o.id, 'max_units'),
    private.plan_limit(o.id, 'max_users'),
    (select count(*)::integer from public.property_sites ps
      where ps.organization_id = o.id and ps.published),
    (select count(*)::integer from public.bookings b
      where b.organization_id = o.id and b.status <> 'cancelled'
        and b.created_at >= now() - interval '30 days'),
    greatest(
      (select max(b.created_at) from public.bookings b where b.organization_id = o.id),
      (select max(a.occurred_at) from public.audit_log a
        where a.organization_id = o.id and a.actor_type <> 'platform_owner'))
  from public.organizations o
  left join public.subscriptions s on s.organization_id = o.id
  left join public.plans pl on pl.id = s.plan_id
  order by o.name;
end $$;

-- Billing history of one organization (what the owner recorded).
create or replace function public.platform_organization_payments(p_organization_id uuid)
returns table (id uuid, paid_at date, amount_minor bigint, currency text, method text, notes text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform_owner();
  return query
  select sp.id, sp.paid_at, sp.amount_minor, sp.currency::text, sp.method, sp.notes
    from public.subscription_payments sp
   where sp.organization_id = p_organization_id
   order by sp.paid_at desc, sp.created_at desc
   limit 24;
end $$;

-- Records one monthly payment collected outside the platform and moves the paid-until date.
-- Payments are never edited or deleted: a mistaken entry is explained in the notes.
create or replace function public.platform_record_payment(
  p_organization_id uuid, p_amount_minor bigint, p_paid_at date, p_method text, p_notes text default null)
returns date language plpgsql security definer set search_path = '' as $$
declare
  v_sub public.subscriptions%rowtype;
  v_currency text;
  v_start date;
  v_end date;
begin
  perform private.require_platform_owner(true);
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_method not in ('transfer', 'cash', 'mercadopago', 'other') then
    raise exception 'invalid_method' using errcode = 'P0001';
  end if;
  if p_paid_at is null or p_paid_at > current_date then
    raise exception 'invalid_date' using errcode = 'P0001';
  end if;
  if p_notes is not null and length(p_notes) > 300 then
    raise exception 'notes_too_long' using errcode = 'P0001';
  end if;

  select * into v_sub from public.subscriptions s
   where s.organization_id = p_organization_id for update;
  if not found then
    raise exception 'organization_not_found' using errcode = 'P0001';
  end if;
  select o.currency::text into v_currency from public.organizations o where o.id = p_organization_id;

  -- Paying ahead extends the current period; paying late starts a new one.
  if v_sub.current_period_end is not null and v_sub.current_period_end >= p_paid_at then
    v_start := coalesce(v_sub.current_period_start, p_paid_at);
    v_end := (v_sub.current_period_end + interval '1 month')::date;
  else
    v_start := p_paid_at;
    v_end := (p_paid_at + interval '1 month')::date;
  end if;

  insert into public.subscription_payments
    (organization_id, subscription_id, amount_minor, currency, paid_at, method, notes, recorded_by)
  values
    (p_organization_id, v_sub.id, p_amount_minor, v_currency, p_paid_at, p_method,
     nullif(btrim(p_notes), ''), (select auth.uid()));

  update public.subscriptions
     set status = 'active', current_period_start = v_start, current_period_end = v_end,
         grace_until = null, updated_at = now()
   where id = v_sub.id;
  return v_end;
end $$;

-- Private notes of the platform owner about each organization ("deal agreed", "setup paid").
-- Separate from subscriptions.notes on purpose: organization owners can read their own subscription
-- row (billing.view), and these notes must never reach them.
create table public.platform_organization_notes (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  notes           text not null default '' check (length(notes) <= 2000),
  updated_at      timestamptz not null default now()
);
alter table public.platform_organization_notes enable row level security;
grant select, insert, update on public.platform_organization_notes to authenticated;

create policy platform_notes_select on public.platform_organization_notes for select to authenticated
  using ((select private.is_platform_owner()));
create policy platform_notes_insert on public.platform_organization_notes for insert to authenticated
  with check ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));
create policy platform_notes_update on public.platform_organization_notes for update to authenticated
  using ((select private.is_platform_owner()))
  with check ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));

create trigger platform_notes_set_updated_at before update on public.platform_organization_notes
  for each row execute function private.set_updated_at();

revoke all on function public.platform_dashboard() from public, anon;
revoke all on function public.platform_organizations_overview() from public, anon;
revoke all on function public.platform_organization_payments(uuid) from public, anon;
revoke all on function public.platform_record_payment(uuid, bigint, date, text, text) from public, anon;
revoke all on function private.payment_state(text, text, date) from public, anon;

grant execute on function public.platform_dashboard() to authenticated;
grant execute on function public.platform_organizations_overview() to authenticated;
grant execute on function public.platform_organization_payments(uuid) to authenticated;
grant execute on function public.platform_record_payment(uuid, bigint, date, text, text) to authenticated;
