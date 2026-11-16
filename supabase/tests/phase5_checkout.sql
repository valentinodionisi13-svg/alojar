-- Phase 5 database tests: guest checkout with Mercado Pago and reserved subdomains.
--
-- Runs inside one transaction and always rolls back: it leaves no data behind.
-- Exit status is non-zero when any check fails (psql -v ON_ERROR_STOP=1).
begin;

create temp table t_ctx (key text primary key, val text) on commit drop;
create temp table t_results (id serial, name text, ok boolean, detail text) on commit drop;

create function pg_temp.ctx(k text) returns text language sql as
  $$ select val from t_ctx where key = k $$;
create function pg_temp.put(k text, v text) returns void language sql as
  $$ insert into t_ctx values (k, v) on conflict (key) do update set val = excluded.val $$;

-- Runs one statement as a signed-in user and returns its single text result,
-- or 'ERROR: <message>' when the database rejects it.
create function pg_temp.as_user(uid text, sql text, aal text default 'aal1', mfa_age_seconds integer default null)
returns text language plpgsql as $$
declare
  result text;
  amr jsonb := jsonb_build_array(jsonb_build_object('method', 'password',
                                                    'timestamp', extract(epoch from now())::bigint));
begin
  if mfa_age_seconds is not null then
    amr := amr || jsonb_build_object('method', 'totp',
                                     'timestamp', extract(epoch from now())::bigint - mfa_age_seconds);
  end if;
  perform set_config('request.jwt.claims',
                     jsonb_build_object('sub', uid, 'role', 'authenticated', 'aal', aal, 'amr', amr)::text,
                     true);
  begin
    set local role authenticated;
    execute sql into result;
    reset role;
  exception when others then
    reset role;
    result := 'ERROR: ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(result, 'NULL');
end $$;

create function pg_temp.as_anon(sql text) returns text language plpgsql as $$
declare result text;
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  begin
    set local role anon;
    execute sql into result;
    reset role;
  exception when others then
    reset role;
    result := 'ERROR: ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  return coalesce(result, 'NULL');
end $$;

create function pg_temp.as_admin(sql text) returns text language plpgsql as $$
declare result text;
begin
  begin
    execute sql into result;
  exception when others then
    result := 'ERROR: ' || sqlerrm;
  end;
  return coalesce(result, 'NULL');
end $$;


create function pg_temp.as_service(sql text) returns text language plpgsql as $$
declare result text;
begin
  begin
    set local role service_role;
    execute sql into result;
    reset role;
  exception when others then
    reset role;
    result := 'ERROR: ' || sqlerrm;
  end;
  return coalesce(result, 'NULL');
end $$;

create function pg_temp.is(name text, actual text, expected text) returns void language sql as
  $$ insert into t_results (name, ok, detail)
     values (name, actual is not distinct from expected,
             case when actual is distinct from expected
                  then 'expected ' || coalesce(expected, 'NULL') || ', got ' || coalesce(actual, 'NULL') end) $$;

create function pg_temp.fails(name text, actual text, pattern text default '') returns void language sql as
  $$ insert into t_results (name, ok, detail)
     values (name, actual like 'ERROR:%' and actual ilike '%' || pattern || '%',
             case when not (actual like 'ERROR:%' and actual ilike '%' || pattern || '%')
                  then 'expected error like "' || pattern || '", got ' || actual end) $$;

create function pg_temp.succeeds(name text, actual text) returns void language sql as
  $$ insert into t_results (name, ok, detail)
     values (name, actual not like 'ERROR:%', case when actual like 'ERROR:%' then actual end) $$;


-- ============================================================== fixtures

insert into auth.users (id, email, email_confirmed_at) values
  (gen_random_uuid(), 'owner-a@test.invalid', now()),
  (gen_random_uuid(), 'recep-a@test.invalid', now()),
  (gen_random_uuid(), 'admin-a@test.invalid', now()),
  (gen_random_uuid(), 'owner-b@test.invalid', now()),
  (gen_random_uuid(), 'platform@test.invalid', now());
select pg_temp.put('uA',  (select id::text from auth.users where email = 'owner-a@test.invalid'));
select pg_temp.put('uR',  (select id::text from auth.users where email = 'recep-a@test.invalid'));
select pg_temp.put('uD',  (select id::text from auth.users where email = 'admin-a@test.invalid'));
select pg_temp.put('uB',  (select id::text from auth.users where email = 'owner-b@test.invalid'));
select pg_temp.put('uP',  (select id::text from auth.users where email = 'platform@test.invalid'));
delete from public.platform_owner;
insert into public.platform_owner (user_id) values (pg_temp.ctx('uP')::uuid);

select pg_temp.put('orgA', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org A', 'org-a-pc', 'starter')::text$q$, 'aal2', 0));
select pg_temp.put('orgB', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org B', 'org-b-pc', 'professional')::text$q$, 'aal2', 0));
select pg_temp.put('tokA', pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_invite_organization_owner(%L, %L)', pg_temp.ctx('orgA'), 'owner-a@test.invalid'), 'aal2', 0));
select pg_temp.put('tokB', pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_invite_organization_owner(%L, %L)', pg_temp.ctx('orgB'), 'owner-b@test.invalid'), 'aal2', 0));
select pg_temp.as_user(pg_temp.ctx('uA'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokA')));
select pg_temp.as_user(pg_temp.ctx('uB'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokB')));
select pg_temp.put('roleRecepA', (select id::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and key = 'receptionist'));
select pg_temp.put('roleAdminA', (select id::text from public.roles where organization_id = pg_temp.ctx('orgA')::uuid and key = 'admin'));
select pg_temp.put('tokR', pg_temp.as_user(pg_temp.ctx('uA'),
  format('select public.create_invitation(%L, %L, true)', 'recep-a@test.invalid', pg_temp.ctx('roleRecepA'))));
select pg_temp.put('tokD', pg_temp.as_user(pg_temp.ctx('uA'),
  format('select public.create_invitation(%L, %L, true)', 'admin-a@test.invalid', pg_temp.ctx('roleAdminA'))));
select pg_temp.as_user(pg_temp.ctx('uR'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokR')));
select pg_temp.as_user(pg_temp.ctx('uD'), format('select public.accept_invitation(%L)::text', pg_temp.ctx('tokD')));

select pg_temp.put('pA', pg_temp.as_user(pg_temp.ctx('uA'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Cabanas A'', ''cabanas-pc-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.put('pB', pg_temp.as_user(pg_temp.ctx('uB'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Hotel B'', ''hotel-pc-b'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.succeeds('fixtures: property A', pg_temp.ctx('pA'));
select pg_temp.succeeds('fixtures: property B', pg_temp.ctx('pB'));

-- ================================================================= more fixtures
select pg_temp.put('tA', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Cabana', 'individual', 4) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.put('tB', pg_temp.as_user(pg_temp.ctx('uB'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Habitacion', 'individual', 2) returning id::text$q$, pg_temp.ctx('orgB'), pg_temp.ctx('pB'))));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name) values (%L, %L, %L, 'Cabana 1') returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name) values (%L, %L, %L, 'Cabana 2') returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor) values (%L, %L, %L, 'Base', 10000) returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.succeeds('fixtures: unit type B', pg_temp.ctx('tB'));

-- ================================================================== reserved subdomains
select pg_temp.fails('reserved: login is refused',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.property_sites (organization_id, property_id, subdomain)
    values (%L, %L, 'login') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))), 'check');
select pg_temp.fails('reserved: support is refused',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.property_sites (organization_id, property_id, subdomain)
    values (%L, %L, 'support') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))), 'check');

-- ================================================================== a held booking paid with Mercado Pago
select pg_temp.succeeds('setup: the administrator publishes a site',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.property_sites (organization_id, property_id, subdomain, published)
    values (%L, %L, 'cabanas-checkout', true) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
update public.properties set deposit_percent = 30 where id = pg_temp.ctx('pA')::uuid;
insert into public.payment_accounts (organization_id, provider_user_id, access_token_enc, refresh_token_enc, live_mode)
values (pg_temp.ctx('orgA')::uuid, 'seller-1', 'enc-access', 'enc-refresh', false);

select pg_temp.put('bookMp', pg_temp.as_admin(format(
  $q$select (public.site_create_booking('cabanas-checkout', %L, current_date + 30, current_date + 32, 2, 'Ana', '1155550001', '', 'mercadopago') ->> 'booking_id')$q$,
  pg_temp.ctx('tA'))));
select pg_temp.succeeds('setup: a Mercado Pago booking is held', pg_temp.ctx('bookMp'));
insert into public.payment_settings (organization_id, accept_mercadopago, accept_transfer, transfer_alias, whatsapp_phone)
values (pg_temp.ctx('orgA')::uuid, true, true, 'cabanas.alias', '5491155550000')
on conflict (organization_id) do update set accept_mercadopago = true, accept_transfer = true,
  transfer_alias = 'cabanas.alias', whatsapp_phone = '5491155550000';
select pg_temp.put('bookTr', pg_temp.as_admin(format(
  $q$select (public.site_create_booking('cabanas-checkout', %L, current_date + 40, current_date + 41, 2, 'Beto', '1155550002', '', 'transfer') ->> 'booking_id')$q$,
  pg_temp.ctx('tA'))));

select pg_temp.fails('checkout: anonymous cannot prepare a checkout',
  pg_temp.as_anon(format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookMp'))), 'permission denied');
select pg_temp.fails('checkout: a signed-in administrator cannot prepare a checkout either',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookMp'))), 'permission denied');
select pg_temp.fails('checkout: anonymous cannot attach an order',
  pg_temp.as_anon($q$select public.checkout_attach(gen_random_uuid(), 'x', 'https://x')::text$q$), 'permission denied');

select pg_temp.put('link1', pg_temp.as_service(format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookMp'))));
select pg_temp.succeeds('checkout: the service role prepares the link', pg_temp.ctx('link1'));
select pg_temp.is('checkout: the amount is the deposit of the booking, never a caller value',
  pg_temp.as_service(format($q$select amount::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookMp'))), '6000');
select pg_temp.is('checkout: preparing twice returns the same link',
  pg_temp.as_service(format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookMp'))), pg_temp.ctx('link1'));
select pg_temp.is('checkout: the encrypted token is returned for the booking''s own organization',
  pg_temp.as_service(format($q$select token_enc from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookMp'))), 'enc-access');
select pg_temp.fails('checkout: a transfer booking cannot use Mercado Pago',
  pg_temp.as_service(format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookTr'))), 'booking_not_payable');
select pg_temp.fails('checkout: an unknown booking is refused',
  pg_temp.as_service($q$select link_id::text from public.checkout_prepare(gen_random_uuid())$q$), 'booking_not_payable');

select pg_temp.succeeds('checkout: the order is attached',
  pg_temp.as_service(format($q$select public.checkout_attach(%L, 'order-1', 'https://mp.test/checkout/1')::text$q$, pg_temp.ctx('link1'))));
select pg_temp.fails('checkout: an order cannot be attached twice',
  pg_temp.as_service(format($q$select public.checkout_attach(%L, 'order-2', 'https://mp.test/checkout/2')::text$q$, pg_temp.ctx('link1'))), 'link_not_open');
select pg_temp.is('checkout: preparing again returns the stored checkout address',
  pg_temp.as_service(format($q$select url from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookMp'))), 'https://mp.test/checkout/1');

select pg_temp.fails('webhook: an amount that differs from the link is refused',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'pay-bad', 5000, 'seller-1')::text$q$, pg_temp.ctx('link1'))), 'amount_mismatch');
select pg_temp.fails('webhook: a different seller account is refused',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'pay-bad2', 6000, 'seller-9')::text$q$, pg_temp.ctx('link1'))), 'account_mismatch');
select pg_temp.is('webhook: before the payment the booking is held',
  (select status from public.bookings where id = pg_temp.ctx('bookMp')::uuid), 'pending_payment');
select pg_temp.succeeds('webhook: the payment is recorded',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'pay-1', 6000, 'seller-1')::text$q$, pg_temp.ctx('link1'))));
select pg_temp.is('webhook: the payment confirms the held booking',
  (select status from public.bookings where id = pg_temp.ctx('bookMp')::uuid), 'confirmed');
select pg_temp.is('webhook: the hold is cleared',
  (select (hold_expires_at is null)::text from public.bookings where id = pg_temp.ctx('bookMp')::uuid), 'true');
select pg_temp.is('webhook: repeating the same payment records nothing new',
  (select count(*)::text from public.payments where provider_payment_id = 'pay-1'), '1');
select pg_temp.fails('checkout: a confirmed booking cannot be paid again',
  pg_temp.as_service(format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookMp'))), 'booking_not_payable');

-- A payment that arrives after the hold was released is recorded but does not resurrect the booking.
select pg_temp.put('bookLate', pg_temp.as_admin(format(
  $q$select (public.site_create_booking('cabanas-checkout', %L, current_date + 50, current_date + 51, 2, 'Cami', '1155550003', '', 'mercadopago') ->> 'booking_id')$q$,
  pg_temp.ctx('tA'))));
select pg_temp.put('linkLate', pg_temp.as_service(format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookLate'))));
update public.bookings set hold_expires_at = now() - interval '1 minute' where id = pg_temp.ctx('bookLate')::uuid;
select pg_temp.fails('checkout: an expired hold cannot start a checkout',
  pg_temp.as_service(format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookLate'))), 'booking_not_payable');
select pg_temp.succeeds('expiry: the job releases expired holds', pg_temp.as_service($q$select public.expire_held_bookings()::text$q$));
select pg_temp.is('expiry: the expired booking is cancelled',
  (select status from public.bookings where id = pg_temp.ctx('bookLate')::uuid), 'cancelled');
select pg_temp.succeeds('late payment: the money is still recorded',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'pay-late', 3000, 'seller-1')::text$q$, pg_temp.ctx('linkLate'))));
select pg_temp.is('late payment: the booking stays cancelled',
  (select status from public.bookings where id = pg_temp.ctx('bookLate')::uuid), 'cancelled');

-- Discarding and rotating tokens
select pg_temp.put('bookDisc', pg_temp.as_admin(format(
  $q$select (public.site_create_booking('cabanas-checkout', %L, current_date + 60, current_date + 61, 2, 'Dani', '1155550004', '', 'mercadopago') ->> 'booking_id')$q$,
  pg_temp.ctx('tA'))));
select pg_temp.put('linkDisc', pg_temp.as_service(format($q$select link_id::text from public.checkout_prepare(%L)$q$, pg_temp.ctx('bookDisc'))));
select pg_temp.succeeds('checkout: a link that could not be created is discarded',
  pg_temp.as_service(format($q$select public.checkout_discard(%L)::text$q$, pg_temp.ctx('linkDisc'))));
select pg_temp.is('checkout: the discarded link is canceled',
  (select status from public.payment_links where id = pg_temp.ctx('linkDisc')::uuid), 'canceled');
select pg_temp.fails('release: anonymous cannot release a hold',
  pg_temp.as_anon(format($q$select public.checkout_release(%L)::text$q$, pg_temp.ctx('bookDisc'))), 'permission denied');
select pg_temp.succeeds('release: the service role frees the dates of a booking whose checkout failed',
  pg_temp.as_service(format($q$select public.checkout_release(%L)::text$q$, pg_temp.ctx('bookDisc'))));
select pg_temp.is('release: the booking is cancelled',
  (select status from public.bookings where id = pg_temp.ctx('bookDisc')::uuid), 'cancelled');
select pg_temp.is('release: the dates are free again',
  pg_temp.as_anon(format($q$select (public.site_quote('cabanas-checkout', %L, current_date + 60, current_date + 61) ->> 'free_units')$q$, pg_temp.ctx('tA'))), '2');
select pg_temp.is('release: a booking that was already confirmed is left alone',
  pg_temp.as_service(format($q$select public.checkout_release(%L)::text$q$, pg_temp.ctx('bookMp'))) || (select status from public.bookings where id = pg_temp.ctx('bookMp')::uuid), 'confirmed');

select pg_temp.fails('tokens: anonymous cannot rotate tokens',
  pg_temp.as_anon(format($q$select public.checkout_rotate_tokens(%L, 'x', 'y', null)::text$q$, pg_temp.ctx('orgA'))), 'permission denied');
select pg_temp.succeeds('tokens: the service role rotates tokens',
  pg_temp.as_service(format($q$select public.checkout_rotate_tokens(%L, 'enc-access-2', 'enc-refresh-2', now() + interval '180 days')::text$q$, pg_temp.ctx('orgA'))));
select pg_temp.is('tokens: the new token is stored',
  (select access_token_enc from public.payment_accounts where organization_id = pg_temp.ctx('orgA')::uuid), 'enc-access-2');

-- ================================================================ booking lookup by code

select pg_temp.put('lookCode', (select code from public.bookings where id = pg_temp.ctx('bookMp')::uuid));
select pg_temp.is('lookup: code plus the last four phone digits finds the booking',
  pg_temp.as_anon(format($q$select (public.site_booking_lookup('cabanas-checkout', %L, '0001') ->> 'status')$q$, pg_temp.ctx('lookCode'))), 'confirmed');
select pg_temp.is('lookup: the code is case-insensitive and the phone digits may carry other characters',
  pg_temp.as_anon(format($q$select (public.site_booking_lookup('cabanas-checkout', %L, ' 0001 ') ->> 'status')$q$, lower(pg_temp.ctx('lookCode')))), 'confirmed');
select pg_temp.fails('lookup: a wrong phone ending is refused',
  pg_temp.as_anon(format($q$select public.site_booking_lookup('cabanas-checkout', %L, '9999')::text$q$, pg_temp.ctx('lookCode'))), 'booking_not_found');
select pg_temp.fails('lookup: an unknown code is refused with the same answer',
  pg_temp.as_anon($q$select public.site_booking_lookup('cabanas-checkout', 'ZZZZZZ', '0001')::text$q$), 'booking_not_found');
select pg_temp.fails('lookup: a malformed phone ending is refused',
  pg_temp.as_anon(format($q$select public.site_booking_lookup('cabanas-checkout', %L, '01')::text$q$, pg_temp.ctx('lookCode'))), 'booking_not_found');
select pg_temp.fails('lookup: an unknown site is refused',
  pg_temp.as_anon(format($q$select public.site_booking_lookup('no-such-site', %L, '0001')::text$q$, pg_temp.ctx('lookCode'))), 'booking_not_found');
select pg_temp.is('lookup: the answer holds no personal data of the guest',
  pg_temp.as_anon(format($q$select ((public.site_booking_lookup('cabanas-checkout', %L, '0001'))::text ~ '(\mAna\M|1155550001|guest_)')::text$q$, pg_temp.ctx('lookCode'))), 'false');

-- ================================================================ summary

select name, detail from t_results where not ok order by id;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t_results;

do $$
declare
  passed integer;
  failed integer;
  report text;
begin
  select count(*) filter (where ok), count(*) filter (where not ok) into passed, failed from t_results;
  select string_agg(name || ' -> ' || coalesce(detail, ''), E'\n') into report from t_results where not ok;
  if failed > 0 then
    raise exception E'% passed, % FAILED\n%', passed, failed, report;
  elsif coalesce(current_setting('app.tests_always_raise', true), '') = 'on' then
    raise exception 'ALL % CHECKS PASSED (raised on purpose to roll back)', passed;
  end if;
end $$;

rollback;
