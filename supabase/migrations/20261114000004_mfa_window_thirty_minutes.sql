-- ADR 0022, adjustment: recording payments and saving notes accept a code entered in the last
-- 30 minutes (one code covers a whole working session). Reversing a payment keeps asking every time
-- (code entered in the last minute), because it changes the money history.

create or replace function private.require_fresh_mfa()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.recent_mfa(interval '30 minutes') then
    raise exception 'mfa_reauthentication_required' using errcode = '42501';
  end if;
end $$;

create function private.require_strict_mfa()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.recent_mfa(interval '1 minute') then
    raise exception 'mfa_reauthentication_required' using errcode = '42501';
  end if;
end $$;
revoke all on function private.require_strict_mfa() from public, anon;

create or replace function public.platform_reverse_payment(p_payment_id uuid)
returns date language plpgsql security definer set search_path = '' as $$
declare
  v_pay public.subscription_payments%rowtype;
  v_sub public.subscriptions%rowtype;
  v_remaining integer;
  v_end date;
  v_start date;
begin
  perform private.require_strict_mfa();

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
