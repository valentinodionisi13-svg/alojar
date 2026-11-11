-- Phase 4 (first part): payments recorded by hand against a booking. Mercado Pago comes later.
-- Rule 9: a payment is never edited or deleted; a mistake is fixed with a reversing entry.
-- Guest payments share nothing with SaaS billing (rule 8).

-- Deposit asked to confirm a booking, as a percentage of the total (informational: it is not enforced).
alter table public.properties
  add column deposit_percent integer not null default 30 check (deposit_percent between 0 and 100);
grant update (deposit_percent) on public.properties to authenticated;

create table public.payments (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null,
  property_id          uuid not null,
  booking_id           uuid not null,
  kind                 text not null check (kind in ('payment', 'reversal')),
  amount_minor         bigint not null check (amount_minor > 0),
  currency             char(3) not null check (currency ~ '^[A-Z]{3}$'),
  method               text not null check (method in ('cash', 'transfer', 'card', 'other')),
  reverses_payment_id  uuid references public.payments (id) on delete restrict,
  reference            text check (reference is null or length(reference) <= 200),
  recorded_by          uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, property_id, booking_id)
    references public.bookings (organization_id, property_id, id),
  check ((kind = 'reversal') = (reverses_payment_id is not null))
);
-- A payment can be reversed once.
create unique index payments_one_reversal_idx on public.payments (reverses_payment_id) where reverses_payment_id is not null;
create index payments_booking_idx on public.payments (organization_id, property_id, booking_id);
create index payments_recorded_by_idx on public.payments (recorded_by);

create or replace function private.payments_are_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'payments_are_immutable' using errcode = 'P0001';
end $$;
create trigger payments_no_update before update on public.payments
  for each row execute function private.payments_are_immutable();
create trigger payments_no_delete before delete on public.payments
  for each row execute function private.payments_are_immutable();

-- Amounts and free-text references stay out of the audit log.
create or replace function private.audit_row_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  ref jsonb := coalesce(row_new, row_old);
  redacted constant text[] := array['contact_name', 'contact_email', 'email', 'full_name', 'phone',
                                    'token_hash', 'notes', 'reference', 'amount_minor'];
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
create trigger audit_payments after insert on public.payments
  for each row execute function private.audit_row_change();

alter table public.payments enable row level security;
grant select on public.payments to authenticated;
create policy payments_select on public.payments for select to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(property_id)
         and (select private.has_permission('bookings.view')));

-- What a booking has actually received: payments minus reversals.
create or replace function private.booking_paid(p_booking_id uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when kind = 'payment' then amount_minor else -amount_minor end), 0)::bigint
    from public.payments where booking_id = p_booking_id
$$;

create or replace function public.record_payment(
  p_booking_id uuid, p_amount_minor bigint, p_method text, p_reference text default null)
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
  if b.status = 'cancelled' then
    raise exception 'booking_cancelled' using errcode = 'P0001';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_method not in ('cash', 'transfer', 'card', 'other') then
    raise exception 'invalid_method' using errcode = 'P0001';
  end if;
  if p_amount_minor > b.total_minor - private.booking_paid(b.id) then
    raise exception 'exceeds_balance' using errcode = 'P0001';
  end if;
  insert into public.payments (organization_id, property_id, booking_id, kind, amount_minor, currency, method, reference, recorded_by)
  values (b.organization_id, b.property_id, b.id, 'payment', p_amount_minor, b.currency, p_method,
          nullif(btrim(p_reference), ''), (select auth.uid()))
  returning id into new_id;
  return new_id;
end $$;

-- Undoes a payment with an opposite entry (refund or correction). The original stays untouched.
create or replace function public.reverse_payment(p_payment_id uuid, p_reference text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  p public.payments;
  new_id uuid;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if not found
     or p.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(p.property_id)
     or not private.has_permission('payments.refund') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if p.kind <> 'payment' or exists (select 1 from public.payments r where r.reverses_payment_id = p.id) then
    raise exception 'already_reversed' using errcode = 'P0001';
  end if;
  insert into public.payments (organization_id, property_id, booking_id, kind, amount_minor, currency, method,
                               reverses_payment_id, reference, recorded_by)
  values (p.organization_id, p.property_id, p.booking_id, 'reversal', p.amount_minor, p.currency, p.method,
          p.id, nullif(btrim(p_reference), ''), (select auth.uid()))
  returning id into new_id;
  return new_id;
end $$;

revoke all on function public.record_payment(uuid, bigint, text, text) from public, anon;
revoke all on function public.reverse_payment(uuid, text) from public, anon;
grant execute on function public.record_payment(uuid, bigint, text, text) to authenticated;
grant execute on function public.reverse_payment(uuid, text) to authenticated;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
