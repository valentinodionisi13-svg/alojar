-- Phase 9: privileges of service_role - what the code needs works, what it does not need is closed.
-- Moved from the R-02 laboratory (docs/audit/R02_PERMISSION_REMEDIATION.md).
-- S1 (what the code really does, including its eleven functions) must pass in every scenario. S2 (everything else is closed)
-- describes the state after M3b and M2b (decision D17, approved), so it is asserted where they are applied (complete and
-- nodefaults). In the scenario until_m3a (only M1, M1b, M2 and M3a) the K checks assert the present, known gap instead.
-- Runs inside one transaction and always rolls back: it leaves no data behind.
-- Exit status is non-zero when any check fails (psql -v ON_ERROR_STOP=1).
-- Scenario (set by scripts/test-db.sh with -v scenario=...; default: complete):
--   complete    every migration of the repository on a database that carries Supabase's default privileges.
--   until_m3a   only M1, M1b, M2 and M3a: service_role still has what Supabase's defaults and migration 3 gave it.
--   nodefaults  every migration on a database WITHOUT Supabase's defaults: what M3a and M3b guarantee by themselves.
\if :{?scenario}
\else
  \set scenario complete
\endif
select (:'scenario' = 'until_m3a') as is_until_m3a, (:'scenario' in ('complete', 'nodefaults')) as is_closed,
       (:'scenario' in ('complete', 'until_m3a', 'nodefaults')) as scenario_ok \gset
begin;
create temp table t_results (id serial, name text, ok boolean, detail text) on commit drop;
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
-- same, for commands without a result, always undone
create function pg_temp.as_service_cmd(sql text) returns text language plpgsql as $$
declare result text;
begin
  begin
    set local role service_role;
    execute sql;
    raise exception using errcode = 'P0099', message = 'lab_rolled_back';
  exception
    when sqlstate 'P0099' then result := 'OK (command was allowed; undone)';
    when others then result := 'ERROR: ' || sqlerrm;
  end;
  reset role;
  return result;
end $$;
-- a business error (not found, invalid...) is fine: the point is that the privilege check passed
create function pg_temp.allowed(name text, actual text) returns void language sql as
  $$ insert into t_results (name, ok, detail) values (name, actual not ilike '%permission denied%', case when actual ilike '%permission denied%' then actual end) $$;
create function pg_temp.denied(name text, actual text) returns void language sql as
  $$ insert into t_results (name, ok, detail) values (name, actual ilike '%permission denied%', case when actual not ilike '%permission denied%' then 'expected permission denied, got ' || actual end) $$;

create function pg_temp.is(name text, actual text, expected text) returns void language sql as
  $$ insert into t_results (name, ok, detail)
     values (name, actual is not distinct from expected,
             case when actual is distinct from expected
                  then 'expected ' || coalesce(expected, 'NULL') || ', got ' || coalesce(actual, 'NULL') end) $$;

select pg_temp.is('scenario: ' || :'scenario' || ' is one of complete, until_m3a, nodefaults', :'scenario_ok', 't');
-- ===================================================== S1: what the code does must keep working
select pg_temp.allowed('S1 webhook: read the seller token by provider and provider_user_id',
  pg_temp.as_service($q$select count(access_token_enc)::text from public.payment_accounts where provider = 'mercadopago' and provider_user_id = '123'$q$));
select pg_temp.allowed('S1 webhook: look up a payment by provider_payment_id',
  pg_temp.as_service($q$select id::text from public.payments where provider_payment_id = 'x' limit 1$q$));
select pg_temp.allowed('S1 paid mail: read the payment link',
  pg_temp.as_service($q$select booking_id::text from public.payment_links where id = gen_random_uuid() limit 1$q$));
select pg_temp.allowed('S1 paid mail: read the booking with unit type, property and guest (the embedded select)',
  pg_temp.as_service($q$select b.code, b.status, b.check_in, b.check_out, b.guests_count, b.total_minor, b.currency, ut.name, p.name, g.full_name, g.email
      from public.bookings b
      left join public.unit_types ut on ut.organization_id = b.organization_id and ut.id = b.unit_type_id
      left join public.properties p on p.organization_id = b.organization_id and p.id = b.property_id
      left join public.guests g on g.organization_id = b.organization_id and g.id = b.guest_id
     where b.id = gen_random_uuid() limit 1$q$));
select pg_temp.allowed('S1 paid mail: read the payments of a booking', pg_temp.as_service($q$select kind, amount_minor::text from public.payments where booking_id = gen_random_uuid() limit 1$q$));
select pg_temp.allowed('S1 function: begin_webhook_event', pg_temp.as_service($q$select public.begin_webhook_event('mercadopago', 'lab-evt-1')::text$q$));
select pg_temp.allowed('S1 function: finish_webhook_event', pg_temp.as_service($q$select public.finish_webhook_event('mercadopago', 'lab-evt-1')::text$q$));
select pg_temp.allowed('S1 function: record_provider_payment', pg_temp.as_service($q$select public.record_provider_payment(gen_random_uuid(), 'lab-pay', 1000, 'u')::text$q$));
select pg_temp.allowed('S1 function: record_provider_refund', pg_temp.as_service($q$select public.record_provider_refund('lab-pay', 'u')::text$q$));
select pg_temp.allowed('S1 function: cancel_provider_link', pg_temp.as_service($q$select public.cancel_provider_link(gen_random_uuid(), 'u')::text$q$));
select pg_temp.allowed('S1 function: checkout_prepare', pg_temp.as_service($q$select public.checkout_prepare(gen_random_uuid())::text$q$));
select pg_temp.allowed('S1 function: checkout_attach', pg_temp.as_service($q$select public.checkout_attach(gen_random_uuid(), 'o', 'https://x')::text$q$));
select pg_temp.allowed('S1 function: checkout_discard', pg_temp.as_service($q$select public.checkout_discard(gen_random_uuid())::text$q$));
select pg_temp.allowed('S1 function: checkout_release', pg_temp.as_service($q$select public.checkout_release(gen_random_uuid())::text$q$));
select pg_temp.allowed('S1 function: checkout_rotate_tokens', pg_temp.as_service($q$select public.checkout_rotate_tokens(gen_random_uuid(), 'a', 'b', now())::text$q$));
select pg_temp.allowed('S1 function: expire_held_bookings (the cron)', pg_temp.as_service($q$select public.expire_held_bookings()::text$q$));

-- ===================================================== K (scenario until_m3a only): the present, known gap
-- Until M3b and M2b are applied, service_role keeps what Supabase's defaults and migration 3 gave it. These checks state that
-- on purpose; where they are applied, the S2 checks below assert the opposite.
\if :is_until_m3a
select pg_temp.allowed('K1 KNOWN GAP until M3b: service_role can still read organizations',
  pg_temp.as_service($q$select count(*)::text from public.organizations$q$));
select pg_temp.allowed('K2 KNOWN GAP until M3b: service_role can still read the refresh token column',
  pg_temp.as_service($q$select count(refresh_token_enc)::text from public.payment_accounts$q$));
select pg_temp.is('K3 KNOWN GAP until M3b: service_role can still execute private functions',
  (select (count(*) > 0)::text from pg_proc where pronamespace = 'private'::regnamespace and prokind = 'f'
      and has_function_privilege('service_role', oid, 'execute')), 'true');
\endif

\if :is_closed
-- ===================================================== S2: what the code never does is closed
select pg_temp.denied('S2 payment_accounts: the refresh token column is not readable', pg_temp.as_service($q$select refresh_token_enc from public.payment_accounts limit 1$q$));
select pg_temp.denied('S2 payment_accounts: select * is not allowed', pg_temp.as_service($q$select * from public.payment_accounts limit 1$q$));
select pg_temp.denied('S2 ' || t || ': not readable', pg_temp.as_service('select count(*)::text from public.' || t))
  from unnest(array['payment_settings','property_sites','guest_accounts','platform_organization_notes','webhook_events','organizations','memberships','audit_log','plans','invitations','profiles','units','rates','unit_occupancy','booking_nights','platform_owner']) t;
select pg_temp.denied('S2 no insert into ' || t, pg_temp.as_service_cmd('insert into public.' || t || ' default values'))
  from unnest(array['payments','bookings','payment_links','guests','platform_owner']) t;
select pg_temp.denied('S2 no update of ' || t, pg_temp.as_service_cmd(format('update public.%I set %I = %I where false', t, c, c)))
  from (values ('payments','amount_minor'),('bookings','status'),('payment_links','status'),('guests','full_name')) x(t, c);
select pg_temp.denied('S2 no delete from ' || t, pg_temp.as_service_cmd('delete from public.' || t || ' where false'))
  from unnest(array['payments','bookings','payment_links','guests']) t;
select pg_temp.denied('S2 no truncate of ' || t, pg_temp.as_service_cmd('truncate public.' || t))
  from unnest(array['payments','bookings','payment_links','guests','payment_accounts']) t;
select pg_temp.denied('S2 function not used by the code: ' || f, pg_temp.as_service('select ' || f))
  from unnest(array['public.my_permissions()::text','public.platform_dashboard()::text','public.quote_stay(gen_random_uuid(), current_date, current_date + 1)::text','public.site_create_booking(''x'', gen_random_uuid(), current_date, current_date + 1, 1, ''a'', ''b'', ''c'', ''d'')::text']) f;
select pg_temp.denied('S2 the audit sequence is not usable', pg_temp.as_service($q$select nextval('public.audit_log_id_seq')::text$q$));

select pg_temp.denied('S2 columns the code never reads are not readable: ' || x.t || '.' || x.c,
  pg_temp.as_service(format('select %I::text from public.%I limit 1', x.c, x.t)))
  from (values ('payments','reference'),('payments','method'),('payment_links','checkout_url'),('payment_links','provider_order_id'),
               ('guests','phone'),('bookings','notes')) x(t, c);
select pg_temp.denied('S2 select * is not allowed on ' || t, pg_temp.as_service('select * from public.' || t || ' limit 1'))
  from unnest(array['payments','payment_links','bookings','guests','unit_types','properties']) t;
select pg_temp.denied('S2 private function not executable: private.current_org_id()', pg_temp.as_service($q$select private.current_org_id()::text$q$));
-- The one private function open to PUBLIC on purpose: private.site_media_org(text) (migration 14) is a pure parser of a Storage path
-- that the Storage policies run as the signed-in user, and it was never granted to authenticated by name. service_role reaches it
-- only through PUBLIC. Closing it would need an explicit grant to authenticated first: not part of R-02.
select pg_temp.is('S2 service_role executes no function of private except the one open to PUBLIC on purpose',
  (select coalesce(string_agg(oid::regprocedure::text, ', ' order by oid::regprocedure::text), 'none') from pg_proc
    where pronamespace = 'private'::regnamespace and prokind = 'f' and has_function_privilege('service_role', oid, 'execute')),
  'private.site_media_org(text)');
select pg_temp.is('S2 service_role executes exactly the eleven functions of the code in public',
  (select count(*)::text from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f'
      and has_function_privilege('service_role', oid, 'execute')), '11');
\endif

select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from t_results;
do $$
declare passed integer; failed integer; report text;
begin
  select count(*) filter (where ok), count(*) filter (where not ok) into passed, failed from t_results;
  select string_agg(name || ' -> ' || coalesce(detail, ''), E'\n') into report from t_results where not ok;
  if failed > 0 then raise exception E'% passed, % FAILED\n%', passed, failed, report; end if;
end $$;
rollback;
