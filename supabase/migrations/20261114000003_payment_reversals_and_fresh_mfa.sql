-- Platform billing, round two (ADR 0022):
--   1. Payments are corrected with a reversing entry, never edited or deleted (rule 9).
--   2. Recording or reversing a payment and saving private notes need a code entered in the
--      last minute, so the owner is asked for it every time.
--   3. Payments carry no free-text note: organization owners can read their own payment rows,
--      so nothing private is written there. Private notes stay in platform_organization_notes.

-- ------------------------------------------------------------------ reversals

alter table public.subscription_payments
  add column reverses_id uuid unique references public.subscription_payments(id);
alter table public.subscription_payments
  add constraint subscription_payments_not_self_reversing check (reverses_id is distinct from id);

-- ------------------------------------------------------------------ fresh MFA

-- Window for the billing operations of the platform owner.
create or replace function private.require_fresh_mfa()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.recent_mfa(interval '1 minute') then
    raise exception 'mfa_reauthentication_required' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_fresh_mfa() from public, anon;

-- ------------------------------------------------------------- record payment

drop function public.platform_record_payment(uuid, bigint, date, text, text);

create function public.platform_record_payment(
  p_organization_id uuid, p_amount_minor bigint, p_paid_at date, p_method text)
returns date language plpgsql security definer set search_path = '' as $$
declare
  v_sub public.subscriptions%rowtype;
  v_currency text;
  v_start date;
  v_end date;
begin
  perform private.require_fresh_mfa();
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_method not in ('transfer', 'cash', 'mercadopago', 'other') then
    raise exception 'invalid_method' using errcode = 'P0001';
  end if;
  if p_paid_at is null or p_paid_at > current_date then
    raise exception 'invalid_date' using errcode = 'P0001';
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
    (organization_id, subscription_id, amount_minor, currency, paid_at, method, recorded_by)
  values
    (p_organization_id, v_sub.id, p_amount_minor, v_currency, p_paid_at, p_method, (select auth.uid()));

  update public.subscriptions
     set status = 'active', current_period_start = v_start, current_period_end = v_end,
         grace_until = null, updated_at = now()
   where id = v_sub.id;
  return v_end;
end $$;

-- --------------------------------------------------------------- reverse payment

-- Adds a reversing entry for one payment and moves the paid-until date one month back.
-- The original stays in the history, marked as reversed. A reversal cannot be reversed;
-- to fix a reversal by mistake, record the payment again.
create function public.platform_reverse_payment(p_payment_id uuid)
returns date language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.subscription_payments%rowtype;
  v_sub public.subscriptions%rowtype;
  v_remaining integer;
  v_end date;
  v_start date;
begin
  perform private.require_fresh_mfa();

  select * into v_pay from public.subscription_payments p where p.id = p_payment_id for update;
  if not found then
    raise exception 'payment_not_found' using errcode = 'P0001';
  end if;
  if v_pay.reverses_id is not null then
    raise exception 'payment_is_reversal' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.subscription_payments r where r.reverses_id = v_pay.id) then
    raise exception 'payment_already_reversed' using errcode = 'P0001';
  end if;

  select * into v_sub from public.subscriptions s where s.id = v_pay.subscription_id for update;

  insert into public.subscription_payments
    (organization_id, subscription_id, amount_minor, currency, paid_at, method, recorded_by, reverses_id)
  values
    (v_pay.organization_id, v_pay.subscription_id, v_pay.amount_minor, v_pay.currency,
     current_date, v_pay.method, (select auth.uid()), v_pay.id);

  select count(*)::integer into v_remaining
    from public.subscription_payments p
   where p.subscription_id = v_sub.id and p.reverses_id is null
     and not exists (select 1 from public.subscription_payments r where r.reverses_id = p.id);

  if v_remaining = 0 then
    -- No valid payment left: the organization goes back to "no payment recorded".
    update public.subscriptions
       set current_period_start = null, current_period_end = null, updated_at = now()
     where id = v_sub.id;
    return null;
  end if;

  if v_sub.current_period_end is null then
    return null;
  end if;
  v_end := (v_sub.current_period_end - interval '1 month')::date;
  v_start := least(coalesce(v_sub.current_period_start, v_end), v_end);
  update public.subscriptions
     set current_period_start = v_start, current_period_end = v_end, updated_at = now()
   where id = v_sub.id;
  return v_end;
end $$;

-- ------------------------------------------------------------- payment history

drop function public.platform_organization_payments(uuid);

create function public.platform_organization_payments(p_organization_id uuid)
returns table (id uuid, paid_at date, amount_minor bigint, currency text, method text,
               reversed_on date, is_reversal boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform_owner();
  return query
  select sp.id, sp.paid_at, sp.amount_minor, sp.currency::text, sp.method,
         (select r.created_at::date from public.subscription_payments r where r.reverses_id = sp.id),
         sp.reverses_id is not null
    from public.subscription_payments sp
   where sp.organization_id = p_organization_id
   order by sp.created_at desc, sp.paid_at desc
   limit 48;
end $$;

-- ----------------------------------- numbers ignore reversed payments and reversals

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
    coalesce((select sum(pl.price_minor)::bigint from public.organizations o
       join public.subscriptions s on s.organization_id = o.id
       join public.plans pl on pl.id = s.plan_id
      where o.status = 'active' and s.status <> 'cancelled' and pl.currency = 'ARS'), 0),
    coalesce((select sum(sp.amount_minor)::bigint from public.subscription_payments sp
      where sp.paid_at >= current_date - 30 and sp.currency = 'ARS'
        and sp.reverses_id is null
        and not exists (select 1 from public.subscription_payments r where r.reverses_id = sp.id)), 0);
end $$;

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
    (select max(sp.paid_at) from public.subscription_payments sp
      where sp.organization_id = o.id and sp.reverses_id is null
        and not exists (select 1 from public.subscription_payments r where r.reverses_id = sp.id)),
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

-- --------------------------------------------------------------- private notes

-- Notes are written only through this function, so a missing code is reported as
-- "mfa_reauthentication_required" and the screen can ask for it.
drop policy platform_notes_insert on public.platform_organization_notes;
drop policy platform_notes_update on public.platform_organization_notes;
revoke insert, update on public.platform_organization_notes from authenticated;

create function public.platform_save_notes(p_organization_id uuid, p_notes text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_fresh_mfa();
  if p_notes is not null and length(p_notes) > 2000 then
    raise exception 'notes_too_long' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.organizations o where o.id = p_organization_id) then
    raise exception 'organization_not_found' using errcode = 'P0001';
  end if;
  insert into public.platform_organization_notes (organization_id, notes)
  values (p_organization_id, coalesce(p_notes, ''))
  on conflict (organization_id) do update set notes = excluded.notes;
end $$;

-- ---------------------------------------------------------------------- grants

revoke all on function public.platform_record_payment(uuid, bigint, date, text) from public, anon;
revoke all on function public.platform_reverse_payment(uuid) from public, anon;
revoke all on function public.platform_organization_payments(uuid) from public, anon;
revoke all on function public.platform_save_notes(uuid, text) from public, anon;

grant execute on function public.platform_record_payment(uuid, bigint, date, text) to authenticated;
grant execute on function public.platform_reverse_payment(uuid) to authenticated;
grant execute on function public.platform_organization_payments(uuid) to authenticated;
grant execute on function public.platform_save_notes(uuid, text) to authenticated;
