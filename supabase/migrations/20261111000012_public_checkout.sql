-- Phase 5: guest checkout with Mercado Pago (ADR 0020) and a wider list of reserved subdomains.

-- ------------------------------------------------------------ reserved subdomains
-- One list for the database and for src/config/brand.ts (the application list contains every name below).
alter table public.property_sites drop constraint property_sites_subdomain_check;
alter table public.property_sites add constraint property_sites_subdomain_check
  check (subdomain ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'
         and subdomain not in ('app', 'admin', 'www', 'api', 'mail', 'smtp', 'ftp', 'status', 'docs', 'help', 'support',
                               'blog', 'static', 'assets', 'cdn', 'auth', 'login', 'staging', 'dev', 'platform'));

-- ------------------------------------------------------------ checkout functions (service role only)
-- The public checkout runs without a signed-in user, so it reaches the seller's encrypted token through these
-- functions, which only the service-role client may call. They never trust a caller-provided amount or organization.

-- Reserves (or finds) the payment link of a held booking that is paid with Mercado Pago, and returns what the
-- server needs to create the order. The amount comes from the booking and the organization's settings.
create or replace function public.checkout_prepare(p_booking_id uuid)
returns table (link_id uuid, amount numeric, currency_code text, org_id uuid, url text,
               token_enc text, refresh_enc text, token_expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  b public.bookings;
  l public.payment_links;
  a public.payment_accounts;
  due bigint;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.status <> 'pending_payment' or b.source <> 'site' or b.pay_method is distinct from 'mercadopago'
     or b.hold_expires_at is null or b.hold_expires_at <= now() then
    raise exception 'booking_not_payable' using errcode = 'P0001';
  end if;
  select * into a from public.payment_accounts pa where pa.organization_id = b.organization_id;
  if not found then
    raise exception 'no_payment_account' using errcode = 'P0001';
  end if;
  due := private.amount_due_now(b.organization_id, b.property_id, b.total_minor);
  if due <= 0 then
    raise exception 'no_deposit_configured' using errcode = 'P0001';
  end if;
  -- A link made for another amount (the settings changed) is retired.
  update public.payment_links pl set status = 'canceled'
   where pl.booking_id = b.id and pl.status = 'pending' and pl.amount_minor <> due;
  select * into l from public.payment_links pl
   where pl.booking_id = b.id and pl.status = 'pending' and pl.amount_minor = due
   order by pl.created_at desc limit 1;
  if not found then
    insert into public.payment_links (organization_id, property_id, booking_id, amount_minor, currency)
    values (b.organization_id, b.property_id, b.id, due, b.currency)
    returning * into l;
  end if;
  return query select l.id, l.amount_minor::numeric, l.currency::text, b.organization_id, l.checkout_url,
                      a.access_token_enc, a.refresh_token_enc, a.expires_at;
end $$;

create or replace function public.checkout_attach(p_link_id uuid, p_order_id text, p_checkout_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.payment_links;
begin
  select * into l from public.payment_links where id = p_link_id for update;
  if not found or l.status <> 'pending' or l.provider_order_id is not null then
    raise exception 'link_not_open' using errcode = 'P0001';
  end if;
  update public.payment_links set provider_order_id = p_order_id, checkout_url = p_checkout_url where id = l.id;
end $$;

create or replace function public.checkout_discard(p_link_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.payment_links set status = 'canceled'
   where id = p_link_id and status = 'pending' and provider_order_id is null
$$;

create or replace function public.checkout_rotate_tokens(
  p_org uuid, p_access_enc text, p_refresh_enc text, p_expires_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if nullif(p_access_enc, '') is null then
    raise exception 'invalid_account' using errcode = 'P0001';
  end if;
  update public.payment_accounts
     set access_token_enc = p_access_enc, refresh_token_enc = coalesce(p_refresh_enc, refresh_token_enc),
         expires_at = p_expires_at, updated_at = now()
   where organization_id = p_org;
end $$;

revoke all on function public.checkout_prepare(uuid) from public, anon, authenticated;
revoke all on function public.checkout_attach(uuid, text, text) from public, anon, authenticated;
revoke all on function public.checkout_discard(uuid) from public, anon, authenticated;
revoke all on function public.checkout_rotate_tokens(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.checkout_prepare(uuid) to service_role;
grant execute on function public.checkout_attach(uuid, text, text) to service_role;
grant execute on function public.checkout_discard(uuid) to service_role;
grant execute on function public.checkout_rotate_tokens(uuid, text, text, timestamptz) to service_role;

-- ------------------------------------------------------------ a Mercado Pago payment confirms a held booking
-- Same function as before plus one step: if the booking is still held, the payment confirms it.
-- Money that arrives after the hold was released stays recorded (it is a fact) and the booking stays cancelled:
-- the owner sees a payment on a cancelled booking and refunds it in Mercado Pago.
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
  update public.bookings set status = 'confirmed', hold_expires_at = null
   where id = l.booking_id and status = 'pending_payment';
  return new_id;
end $$;

-- ------------------------------------------------------------ release a hold when the checkout could not start
-- The guest could not reach Mercado Pago: free the dates now so they can try again right away.
create or replace function public.checkout_release(p_booking_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare b public.bookings;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.status <> 'pending_payment' or b.source <> 'site' or b.pay_method is distinct from 'mercadopago' then
    return;
  end if;
  update public.payment_links set status = 'canceled'
   where booking_id = b.id and status = 'pending' and provider_order_id is null;
  update public.bookings set hold_expires_at = now() - interval '1 second' where id = b.id;
  perform private.release_expired_holds(b.organization_id);
end $$;
revoke all on function public.checkout_release(uuid) from public, anon, authenticated;
grant execute on function public.checkout_release(uuid) to service_role;
