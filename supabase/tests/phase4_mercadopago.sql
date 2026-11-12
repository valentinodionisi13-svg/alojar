-- Phase 4 database tests: Mercado Pago account, payment links, webhook functions.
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
  $q$select public.platform_create_organization('Org A', 'org-a-mp', 'starter')::text$q$, 'aal2', 0));
select pg_temp.put('orgB', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org B', 'org-b-mp', 'professional')::text$q$, 'aal2', 0));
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
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Cabanas A'', ''cabanas-mp-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.put('pB', pg_temp.as_user(pg_temp.ctx('uB'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Hotel B'', ''hotel-mp-b'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.succeeds('fixtures: property A', pg_temp.ctx('pA'));
select pg_temp.succeeds('fixtures: property B', pg_temp.ctx('pB'));

-- ================================================================= more fixtures
select pg_temp.put('tA', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Cabana', 'individual', 4) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name) values (%L, %L, %L, 'Cabana 1') returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name) values (%L, %L, %L, 'Cabana 2') returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor) values (%L, %L, %L, 'Base', 10000) returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.put('b1', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.create_booking(%L, current_date + 1, current_date + 4, 2, 'Ana Perez', '1155550001')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.put('b2', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.create_booking(%L, current_date + 1, current_date + 3, 2, 'Luis Gomez', '1155550002')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.succeeds('fixtures: booking 1', pg_temp.ctx('b1'));
select pg_temp.succeeds('fixtures: booking 2', pg_temp.ctx('b2'));

-- ================================================================= account
select pg_temp.fails('account: a link cannot be made before connecting',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.prepare_payment_link(%L, 1000)::text$q$, pg_temp.ctx('b1'))), 'no_payment_account');
select pg_temp.fails('account: an administrator cannot connect',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$select public.connect_payment_account('111', 'enc-a', 'enc-r', now() + interval '180 days', false)::text$q$), 'forbidden');
select pg_temp.fails('account: a receptionist cannot connect',
  pg_temp.as_user(pg_temp.ctx('uR'), $q$select public.connect_payment_account('111', 'enc-a', 'enc-r', now() + interval '180 days', false)::text$q$), 'forbidden');
select pg_temp.is('account: not connected yet',
  pg_temp.as_user(pg_temp.ctx('uR'), $q$select public.payment_account_connected()::text$q$), 'false');
select pg_temp.succeeds('account: the owner connects',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.connect_payment_account('111', 'enc-a', 'enc-r', now() + interval '180 days', false)::text$q$));
select pg_temp.fails('account: the same Mercado Pago account cannot serve two organizations',
  pg_temp.as_user(pg_temp.ctx('uB'), $q$select public.connect_payment_account('111', 'enc-x', null, null, false)::text$q$), 'account_in_use');
select pg_temp.succeeds('account: reconnecting replaces the tokens',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.connect_payment_account('111', 'enc-a2', 'enc-r2', now() + interval '180 days', false)::text$q$));
select pg_temp.is('account: still one row for the organization',
  (select count(*)::text from public.payment_accounts where organization_id = pg_temp.ctx('orgA')::uuid), '1');
select pg_temp.fails('account: token columns cannot be read directly',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select access_token_enc from public.payment_accounts limit 1$q$), 'permission denied');
select pg_temp.is('account: the owner sees the account without secrets',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select provider_user_id from public.payment_accounts$q$), '111');
select pg_temp.is('account: an administrator sees nothing',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$select count(*)::text from public.payment_accounts$q$), '0');
select pg_temp.is('account: another organization sees nothing',
  pg_temp.as_user(pg_temp.ctx('uB'), $q$select count(*)::text from public.payment_accounts$q$), '0');
select pg_temp.is('account: a receptionist gets the encrypted token to charge',
  pg_temp.as_user(pg_temp.ctx('uR'), $q$select access_token_enc from public.get_payment_account_secrets()$q$), 'enc-a2');
select pg_temp.is('account: another organization gets no token',
  pg_temp.as_user(pg_temp.ctx('uB'), $q$select count(*)::text from public.get_payment_account_secrets()$q$), '0');
select pg_temp.fails('account: anonymous cannot read tokens',
  pg_temp.as_anon($q$select count(*)::text from public.get_payment_account_secrets()$q$), 'permission denied');
select pg_temp.is('account: a receptionist sees that charging is available',
  pg_temp.as_user(pg_temp.ctx('uR'), $q$select public.payment_account_connected()::text$q$), 'true');
select pg_temp.is('account: another organization does not',
  pg_temp.as_user(pg_temp.ctx('uB'), $q$select public.payment_account_connected()::text$q$), 'false');
select pg_temp.succeeds('account: tokens can be rotated by whoever charges',
  pg_temp.as_user(pg_temp.ctx('uR'), $q$select public.rotate_payment_account_tokens('enc-a3', null, now() + interval '180 days')::text$q$));
select pg_temp.is('account: rotation keeps the refresh token when none is sent',
  pg_temp.as_user(pg_temp.ctx('uR'), $q$select refresh_token_enc from public.get_payment_account_secrets()$q$), 'enc-r2');

-- ================================================================= links
select pg_temp.fails('link: cannot exceed the balance',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.prepare_payment_link(%L, 30001)::text$q$, pg_temp.ctx('b1'))), 'exceeds_balance');
select pg_temp.fails('link: zero is refused',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.prepare_payment_link(%L, 0)::text$q$, pg_temp.ctx('b1'))), 'invalid_amount');
select pg_temp.fails('link: another organization cannot create one for this booking',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.prepare_payment_link(%L, 1000)::text$q$, pg_temp.ctx('b1'))), 'forbidden');
select pg_temp.put('l1', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.prepare_payment_link(%L, 9000)::text$q$, pg_temp.ctx('b1'))));
select pg_temp.succeeds('link: a receptionist prepares a deposit link', pg_temp.ctx('l1'));
select pg_temp.is('link: it starts pending with the booking currency',
  (select status || ':' || currency from public.payment_links where id = pg_temp.ctx('l1')::uuid), 'pending:ARS');
select pg_temp.succeeds('link: the provider answer is attached',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.attach_payment_link(%L, 'ORD-1', 'https://pay.invalid/1')::text$q$, pg_temp.ctx('l1'))));
select pg_temp.fails('link: it cannot be attached twice',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.attach_payment_link(%L, 'ORD-2', 'https://pay.invalid/2')::text$q$, pg_temp.ctx('l1'))), 'link_not_open');
select pg_temp.fails('link: another organization cannot attach',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.attach_payment_link(%L, 'ORD-3', 'x')::text$q$, pg_temp.ctx('l1'))), 'forbidden');
select pg_temp.is('link: the owner of the booking sees it',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select checkout_url from public.payment_links where id = %L$q$, pg_temp.ctx('l1'))), 'https://pay.invalid/1');
select pg_temp.is('link: another organization does not',
  pg_temp.as_user(pg_temp.ctx('uB'), $q$select count(*)::text from public.payment_links$q$), '0');
select pg_temp.fails('link: signed-in users cannot write the table',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$update public.payment_links set status = 'paid' where id = %L$q$, pg_temp.ctx('l1'))), 'permission denied');
select pg_temp.put('l2', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.prepare_payment_link(%L, 5000)::text$q$, pg_temp.ctx('b2'))));
select pg_temp.succeeds('link: a failed creation can be discarded',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.discard_payment_link(%L)::text$q$, pg_temp.ctx('l2'))));
select pg_temp.is('link: the discarded link is canceled',
  (select status from public.payment_links where id = pg_temp.ctx('l2')::uuid), 'canceled');

-- ================================================================= webhook functions
select pg_temp.fails('webhook: signed-in users cannot call the provider functions',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$select public.record_provider_payment(%L, 'PAY-1', 9000, '111')::text$q$, pg_temp.ctx('l1'))), 'permission denied');
select pg_temp.fails('webhook: anonymous cannot either',
  pg_temp.as_anon($q$select public.begin_webhook_event('mercadopago', 'evt-0')::text$q$), 'permission denied');
select pg_temp.fails('webhook: the event table is closed to signed-in users',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select count(*)::text from public.webhook_events$q$), 'permission denied');
select pg_temp.is('webhook: a new event is processed',
  pg_temp.as_service($q$select public.begin_webhook_event('mercadopago', 'evt-1')::text$q$), 'true');
select pg_temp.fails('webhook: an order reported by another seller account is refused',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'PAY-7', 9000, '999')::text$q$, pg_temp.ctx('l1'))), 'account_mismatch');
select pg_temp.succeeds('webhook: the payment is recorded',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'PAY-1', 9000, '111')::text$q$, pg_temp.ctx('l1'))));
select pg_temp.is('webhook: the balance reflects it',
  (select private.booking_paid(pg_temp.ctx('b1')::uuid)::text), '9000');
select pg_temp.is('webhook: the link is paid',
  (select status from public.payment_links where id = pg_temp.ctx('l1')::uuid), 'paid');
select pg_temp.is('webhook: the entry is marked as Mercado Pago with no human author',
  (select method || ':' || coalesce(recorded_by::text, 'none') from public.payments where provider_payment_id = 'PAY-1'), 'mercadopago:none');
select pg_temp.succeeds('webhook: a repeated notification is accepted',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'PAY-1', 9000, '111')::text$q$, pg_temp.ctx('l1'))));
select pg_temp.is('webhook: and records nothing twice',
  (select count(*)::text from public.payments where provider_payment_id = 'PAY-1'), '1');
select pg_temp.succeeds('webhook: the event is finished',
  pg_temp.as_service($q$select public.finish_webhook_event('mercadopago', 'evt-1')::text$q$));
select pg_temp.is('webhook: a finished event is not processed again',
  pg_temp.as_service($q$select public.begin_webhook_event('mercadopago', 'evt-1')::text$q$), 'false');
select pg_temp.is('webhook: an unfinished event is retried',
  pg_temp.as_service($q$select public.begin_webhook_event('mercadopago', 'evt-2')::text$q$) || ':' ||
  pg_temp.as_service($q$select public.begin_webhook_event('mercadopago', 'evt-2')::text$q$), 'true:true');
select pg_temp.fails('webhook: an amount that differs from the link is refused',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'PAY-9', 8999, '111')::text$q$, pg_temp.ctx('l1'))), 'amount_mismatch');
select pg_temp.fails('webhook: an unknown link is refused',
  pg_temp.as_service($q$select public.record_provider_payment(gen_random_uuid(), 'PAY-8', 100, '111')::text$q$), 'unknown_link');
select pg_temp.fails('webhook: a Mercado Pago payment cannot be reversed by hand',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$select public.reverse_payment(%L)::text$q$, (select id::text from public.payments where provider_payment_id = 'PAY-1'))), 'provider_payment');

-- ================================================================= refunds
select pg_temp.succeeds('refund: the provider refund is recorded as a reversal',
  pg_temp.as_service($q$select public.record_provider_refund('PAY-1', '111')::text$q$));
select pg_temp.is('refund: the balance returns to zero',
  (select private.booking_paid(pg_temp.ctx('b1')::uuid)::text), '0');
select pg_temp.succeeds('refund: a repeated refund notice is accepted',
  pg_temp.as_service($q$select public.record_provider_refund('PAY-1', '111')::text$q$));
select pg_temp.is('refund: and records one reversal only',
  (select count(*)::text from public.payments where kind = 'reversal' and booking_id = pg_temp.ctx('b1')::uuid), '1');
select pg_temp.fails('refund: another seller account cannot refund it',
  pg_temp.as_service($q$select public.record_provider_refund('PAY-1', '999')::text$q$), 'account_mismatch');
select pg_temp.fails('refund: an unknown payment is refused',
  pg_temp.as_service($q$select public.record_provider_refund('NOPE', '111')::text$q$), 'unknown_payment');
select pg_temp.is('refund: the link shows refunded',
  (select status from public.payment_links where id = pg_temp.ctx('l1')::uuid), 'refunded');

-- ================================================================= cancelled booking still keeps real money
select pg_temp.put('l3', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.prepare_payment_link(%L, 5000)::text$q$, pg_temp.ctx('b2'))));
select pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.cancel_booking(%L, 'test')::text$q$, pg_temp.ctx('b2')));
select pg_temp.fails('cancelled: no new link for a cancelled booking',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.prepare_payment_link(%L, 100)::text$q$, pg_temp.ctx('b2'))), 'booking_cancelled');
select pg_temp.succeeds('cancelled: money that arrives after cancelling is recorded anyway',
  pg_temp.as_service(format($q$select public.record_provider_payment(%L, 'PAY-3', 5000, '111')::text$q$, pg_temp.ctx('l3'))));

-- ================================================================= disconnect
select pg_temp.fails('disconnect: an administrator cannot',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$select public.disconnect_payment_account()::text$q$), 'forbidden');
select pg_temp.succeeds('disconnect: the owner can',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.disconnect_payment_account()::text$q$));
select pg_temp.is('disconnect: tokens are gone',
  (select count(*)::text from public.payment_accounts where organization_id = pg_temp.ctx('orgA')::uuid), '0');
select pg_temp.is('disconnect: payment history stays',
  (select count(*)::text from public.payments where provider_payment_id in ('PAY-1', 'PAY-3')), '2');

-- ================================================================== audit
select pg_temp.is('audit: amounts never reach the log',
  (select count(*)::text from public.audit_log
    where entity_type = 'payments' and metadata::text like '%amount_minor%'), '0');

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
