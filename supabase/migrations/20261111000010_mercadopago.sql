-- Phase 4 (second part): Mercado Pago. Each organization connects its own account; guests pay through a link.
-- Rules: 9 (payments immutable), 10 (webhooks: idempotency, re-fetch), 11 (service role only in webhooks),
-- 21 (no secrets in logs). Tokens are encrypted by the application before they reach the database.

-- ---------------------------------------------------------------- payments: provider rows
alter table public.payments drop constraint if exists payments_method_check;
alter table public.payments
  add constraint payments_method_check check (method in ('cash', 'transfer', 'card', 'other', 'mercadopago'));
alter table public.payments add column provider_payment_id text check (provider_payment_id is null or length(provider_payment_id) <= 100);
-- One provider payment is recorded once, whatever the number of notifications.
create unique index payments_provider_payment_idx on public.payments (provider_payment_id) where provider_payment_id is not null;

-- ---------------------------------------------------------------- connected account (one per organization)
create table public.payment_accounts (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references public.organizations (id) on delete cascade,
  provider          text not null default 'mercadopago' check (provider = 'mercadopago'),
  provider_user_id  text not null check (length(provider_user_id) <= 50),
  access_token_enc  text not null,
  refresh_token_enc text,
  expires_at        timestamptz,
  live_mode         boolean not null default false,
  connected_by      uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (organization_id),
  unique (provider, provider_user_id)
);
create index payment_accounts_connected_by_idx on public.payment_accounts (connected_by);
alter table public.payment_accounts enable row level security;
revoke all on public.payment_accounts from anon, authenticated;
-- The token columns are not selectable by any signed-in user, only through the functions below.
grant select (id, organization_id, provider, provider_user_id, expires_at, live_mode, created_at, updated_at)
  on public.payment_accounts to authenticated;
create policy payment_accounts_select on public.payment_accounts for select to authenticated
  using (organization_id = private.current_org_id() and private.has_permission('payment_accounts.manage'));

-- ---------------------------------------------------------------- payment links
create table public.payment_links (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null,
  property_id       uuid not null,
  booking_id        uuid not null,
  amount_minor      bigint not null check (amount_minor > 0),
  currency          char(3) not null check (currency ~ '^[A-Z]{3}$'),
  status            text not null default 'pending' check (status in ('pending', 'paid', 'canceled', 'refunded')),
  provider_order_id text check (provider_order_id is null or length(provider_order_id) <= 100),
  checkout_url      text check (checkout_url is null or length(checkout_url) <= 1000),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, property_id, booking_id)
    references public.bookings (organization_id, property_id, id)
);
create index payment_links_booking_idx on public.payment_links (organization_id, property_id, booking_id);
create index payment_links_created_by_idx on public.payment_links (created_by);
create unique index payment_links_order_idx on public.payment_links (provider_order_id) where provider_order_id is not null;
alter table public.payment_links enable row level security;
revoke all on public.payment_links from anon, authenticated;
grant select on public.payment_links to authenticated;
create policy payment_links_select on public.payment_links for select to authenticated
  using (organization_id = private.current_org_id() and private.can_access_property(property_id)
         and private.has_permission('bookings.view'));

-- ---------------------------------------------------------------- webhook events (infrastructure: no tenant data)
-- Written only by the service role from the webhook route. No policies: nobody else can read it.
create table public.webhook_events (
  id           uuid primary key default gen_random_uuid(),
  provider     text not null,
  event_id     text not null check (length(event_id) <= 200),
  received_at  timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, event_id)
);
alter table public.webhook_events enable row level security;
revoke all on public.webhook_events from anon, authenticated;

-- ---------------------------------------------------------------- account functions (signed-in users)
create or replace function public.connect_payment_account(
  p_provider_user_id text, p_access_enc text, p_refresh_enc text, p_expires_at timestamptz, p_live_mode boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  org uuid := private.current_org_id();
  new_id uuid;
begin
  if org is null or not private.has_permission('payment_accounts.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  if nullif(btrim(p_provider_user_id), '') is null or nullif(p_access_enc, '') is null then
    raise exception 'invalid_account' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.payment_accounts
              where provider = 'mercadopago' and provider_user_id = p_provider_user_id and organization_id <> org) then
    raise exception 'account_in_use' using errcode = 'P0001';
  end if;
  insert into public.payment_accounts (organization_id, provider_user_id, access_token_enc, refresh_token_enc,
                                       expires_at, live_mode, connected_by)
  values (org, p_provider_user_id, p_access_enc, p_refresh_enc, p_expires_at, coalesce(p_live_mode, false), (select auth.uid()))
  on conflict (organization_id) do update
    set provider_user_id = excluded.provider_user_id, access_token_enc = excluded.access_token_enc,
        refresh_token_enc = excluded.refresh_token_enc, expires_at = excluded.expires_at,
        live_mode = excluded.live_mode, connected_by = excluded.connected_by, updated_at = now()
  returning id into new_id;
  return new_id;
end $$;

create or replace function public.disconnect_payment_account()
returns void language plpgsql security definer set search_path = '' as $$
declare org uuid := private.current_org_id();
begin
  if org is null or not private.has_permission('payment_accounts.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.org_is_writable() then
    raise exception 'organization_suspended' using errcode = '42501';
  end if;
  delete from public.payment_accounts where organization_id = org;
end $$;

-- The encrypted tokens, for the people who may charge. Useless without the key held by the application.
create or replace function public.get_payment_account_secrets()
returns table (provider_user_id text, access_token_enc text, refresh_token_enc text, expires_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare org uuid := private.current_org_id();
begin
  if org is null or not (private.has_permission('payments.record') or private.has_permission('payment_accounts.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query select a.provider_user_id, a.access_token_enc, a.refresh_token_enc, a.expires_at
                 from public.payment_accounts a where a.organization_id = org;
end $$;

-- Whether charging by link is available, for people who cannot see the account itself.
create or replace function public.payment_account_connected()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.payment_accounts a where a.organization_id = private.current_org_id())
     and (private.has_permission('payments.record') or private.has_permission('payment_accounts.manage'))
$$;

create or replace function public.rotate_payment_account_tokens(
  p_access_enc text, p_refresh_enc text, p_expires_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare org uuid := private.current_org_id();
begin
  if org is null or not (private.has_permission('payments.record') or private.has_permission('payment_accounts.manage')) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if nullif(p_access_enc, '') is null then
    raise exception 'invalid_account' using errcode = 'P0001';
  end if;
  update public.payment_accounts
     set access_token_enc = p_access_enc, refresh_token_enc = coalesce(p_refresh_enc, refresh_token_enc),
         expires_at = p_expires_at, updated_at = now()
   where organization_id = org;
end $$;

-- ---------------------------------------------------------------- payment link functions (signed-in users)
-- Step 1: validate and reserve the link. Its id is the external reference sent to Mercado Pago.
create or replace function public.prepare_payment_link(p_booking_id uuid, p_amount_minor bigint)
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
  if not exists (select 1 from public.payment_accounts where organization_id = b.organization_id) then
    raise exception 'no_payment_account' using errcode = 'P0001';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 then
    raise exception 'invalid_amount' using errcode = 'P0001';
  end if;
  if p_amount_minor > b.total_minor - private.booking_paid(b.id) then
    raise exception 'exceeds_balance' using errcode = 'P0001';
  end if;
  insert into public.payment_links (organization_id, property_id, booking_id, amount_minor, currency, created_by)
  values (b.organization_id, b.property_id, b.id, p_amount_minor, b.currency, (select auth.uid()))
  returning id into new_id;
  return new_id;
end $$;

-- Step 2: store what Mercado Pago answered.
create or replace function public.attach_payment_link(p_link_id uuid, p_order_id text, p_checkout_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.payment_links;
begin
  select * into l from public.payment_links where id = p_link_id for update;
  if not found
     or l.organization_id is distinct from private.current_org_id()
     or not private.can_access_property(l.property_id)
     or not private.has_permission('payments.record') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if l.status <> 'pending' or l.provider_order_id is not null then
    raise exception 'link_not_open' using errcode = 'P0001';
  end if;
  update public.payment_links set provider_order_id = p_order_id, checkout_url = p_checkout_url where id = l.id;
end $$;

-- A link that could not be created at the provider is discarded.
create or replace function public.discard_payment_link(p_link_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.payment_links;
begin
  select * into l from public.payment_links where id = p_link_id for update;
  if not found
     or l.organization_id is distinct from private.current_org_id()
     or not private.has_permission('payments.record') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if l.status = 'pending' and l.provider_order_id is null then
    update public.payment_links set status = 'canceled' where id = l.id;
  end if;
end $$;

-- ---------------------------------------------------------------- webhook functions (service role only)
-- True when the event is new or was received before but never finished; false when it is already done.
create or replace function public.begin_webhook_event(p_provider text, p_event_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare done timestamptz;
begin
  insert into public.webhook_events (provider, event_id) values (p_provider, p_event_id)
  on conflict (provider, event_id) do nothing;
  select processed_at into done from public.webhook_events where provider = p_provider and event_id = p_event_id;
  return done is null;
end $$;

create or replace function public.finish_webhook_event(p_provider text, p_event_id text)
returns void language sql security definer set search_path = '' as $$
  update public.webhook_events set processed_at = now() where provider = p_provider and event_id = p_event_id
$$;

-- Money that really arrived is recorded even if the booking was cancelled or paid in the meantime: it is a fact.
create or replace function public.record_provider_payment(
  p_link_id uuid, p_provider_payment_id text, p_amount_minor bigint, p_provider_user_id text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  l public.payment_links;
  existing uuid;
  new_id uuid;
begin
  select id into existing from public.payments where provider_payment_id = p_provider_payment_id;
  if existing is not null then
    return existing;
  end if;
  select * into l from public.payment_links where id = p_link_id for update;
  if not found then
    raise exception 'unknown_link' using errcode = 'P0001';
  end if;
  -- The seller account that reported the order must be the one connected by the link's organization.
  if not exists (select 1 from public.payment_accounts
                  where organization_id = l.organization_id and provider_user_id = p_provider_user_id) then
    raise exception 'account_mismatch' using errcode = 'P0001';
  end if;
  if p_amount_minor is null or p_amount_minor <> l.amount_minor then
    raise exception 'amount_mismatch' using errcode = 'P0001';
  end if;
  insert into public.payments (organization_id, property_id, booking_id, kind, amount_minor, currency, method,
                               reference, provider_payment_id)
  values (l.organization_id, l.property_id, l.booking_id, 'payment', l.amount_minor, l.currency, 'mercadopago',
          'Mercado Pago', p_provider_payment_id)
  returning id into new_id;
  update public.payment_links set status = 'paid' where id = l.id;
  return new_id;
end $$;

create or replace function public.record_provider_refund(p_provider_payment_id text, p_provider_user_id text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  p public.payments;
  existing uuid;
  new_id uuid;
begin
  select * into p from public.payments where provider_payment_id = p_provider_payment_id and kind = 'payment' for update;
  if not found then
    raise exception 'unknown_payment' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.payment_accounts
                  where organization_id = p.organization_id and provider_user_id = p_provider_user_id) then
    raise exception 'account_mismatch' using errcode = 'P0001';
  end if;
  select id into existing from public.payments where reverses_payment_id = p.id;
  if existing is not null then
    return existing;
  end if;
  insert into public.payments (organization_id, property_id, booking_id, kind, amount_minor, currency, method,
                               reverses_payment_id, reference)
  values (p.organization_id, p.property_id, p.booking_id, 'reversal', p.amount_minor, p.currency, p.method,
          p.id, 'Mercado Pago')
  returning id into new_id;
  update public.payment_links set status = 'refunded'
   where organization_id = p.organization_id and booking_id = p.booking_id and status = 'paid' and amount_minor = p.amount_minor;
  return new_id;
end $$;

create or replace function public.cancel_provider_link(p_link_id uuid, p_provider_user_id text)
returns void language sql security definer set search_path = '' as $$
  update public.payment_links l set status = 'canceled'
   where l.id = p_link_id and l.status = 'pending'
     and exists (select 1 from public.payment_accounts a
                  where a.organization_id = l.organization_id and a.provider_user_id = p_provider_user_id)
$$;

-- ---------------------------------------------------------------- manual refunds of provider payments are not possible
-- A reversal made by hand would not move any money: refunds of Mercado Pago payments happen in Mercado Pago.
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
  if p.method = 'mercadopago' then
    raise exception 'provider_payment' using errcode = 'P0001';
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

-- ---------------------------------------------------------------- grants
revoke all on function public.connect_payment_account(text, text, text, timestamptz, boolean) from public, anon;
revoke all on function public.disconnect_payment_account() from public, anon;
revoke all on function public.get_payment_account_secrets() from public, anon;
revoke all on function public.rotate_payment_account_tokens(text, text, timestamptz) from public, anon;
revoke all on function public.payment_account_connected() from public, anon;
revoke all on function public.prepare_payment_link(uuid, bigint) from public, anon;
revoke all on function public.attach_payment_link(uuid, text, text) from public, anon;
revoke all on function public.discard_payment_link(uuid) from public, anon;
revoke all on function public.reverse_payment(uuid, text) from public, anon;
grant execute on function public.connect_payment_account(text, text, text, timestamptz, boolean) to authenticated;
grant execute on function public.disconnect_payment_account() to authenticated;
grant execute on function public.get_payment_account_secrets() to authenticated;
grant execute on function public.rotate_payment_account_tokens(text, text, timestamptz) to authenticated;
grant execute on function public.payment_account_connected() to authenticated;
grant execute on function public.prepare_payment_link(uuid, bigint) to authenticated;
grant execute on function public.attach_payment_link(uuid, text, text) to authenticated;
grant execute on function public.discard_payment_link(uuid) to authenticated;
grant execute on function public.reverse_payment(uuid, text) to authenticated;

-- Webhook functions: the service role only.
revoke all on function public.begin_webhook_event(text, text) from public, anon, authenticated;
revoke all on function public.finish_webhook_event(text, text) from public, anon, authenticated;
revoke all on function public.record_provider_payment(uuid, text, bigint, text) from public, anon, authenticated;
revoke all on function public.record_provider_refund(text, text) from public, anon, authenticated;
revoke all on function public.cancel_provider_link(uuid, text) from public, anon, authenticated;
grant execute on function public.begin_webhook_event(text, text) to service_role;
grant execute on function public.finish_webhook_event(text, text) to service_role;
grant execute on function public.record_provider_payment(uuid, text, bigint, text) to service_role;
grant execute on function public.record_provider_refund(text, text) to service_role;
grant execute on function public.cancel_provider_link(uuid, text) to service_role;
