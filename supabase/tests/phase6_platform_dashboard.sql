-- Phase 6 database tests: platform dashboard, billing status and manual payments.
--
-- Runs inside one transaction and always rolls back.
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
  $q$select public.platform_create_organization('Org A', 'org-a-ps', 'starter')::text$q$, 'aal2', 0));
select pg_temp.put('orgB', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org B', 'org-b-ps', 'professional')::text$q$, 'aal2', 0));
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
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Cabanas A'', ''cabanas-ps-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.put('pB', pg_temp.as_user(pg_temp.ctx('uB'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Hotel B'', ''hotel-ps-b'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.succeeds('fixtures: property A', pg_temp.ctx('pA'));
select pg_temp.succeeds('fixtures: property B', pg_temp.ctx('pB'));

-- ============================================================ access boundaries

select pg_temp.is('dashboard: the platform owner reads global counters',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select organizations_active::text from public.platform_dashboard()', 'aal2', 0), '2');
select pg_temp.fails('dashboard: an organization owner cannot read it',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select organizations_active::text from public.platform_dashboard()'), 'forbidden');
select pg_temp.fails('dashboard: the platform owner without MFA cannot read it',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select organizations_active::text from public.platform_dashboard()', 'aal1'), 'forbidden');
select pg_temp.fails('dashboard: anonymous visitors cannot read it',
  pg_temp.as_anon('select organizations_active::text from public.platform_dashboard()'), 'permission denied');
select pg_temp.fails('overview: an organization owner cannot list organizations',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select organization_id::text from public.platform_organizations_overview() limit 1'), 'forbidden');
select pg_temp.fails('overview: anonymous visitors cannot list organizations',
  pg_temp.as_anon('select organization_id::text from public.platform_organizations_overview() limit 1'), 'permission denied');
select pg_temp.fails('payments: an organization owner cannot record a payment',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('select public.platform_record_payment(%L, 5000000, current_date, ''transfer'')::text', pg_temp.ctx('orgA')), 'aal2', 0), 'forbidden');
select pg_temp.fails('payments: an organization owner cannot read the payment history',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('select id::text from public.platform_organization_payments(%L)', pg_temp.ctx('orgA'))), 'forbidden');

-- ======================================================== numbers and billing state

select pg_temp.is('dashboard: expected monthly income adds the plan prices of active organizations',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select expected_monthly_minor::text from public.platform_dashboard()', 'aal2', 0), '12000000');
select pg_temp.is('overview: a new organization has no payment recorded yet',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select payment_state from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgA')), 'aal2', 0), 'unpaid');
select pg_temp.is('overview: usage counters per organization',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select properties::text || ''/'' || users::text || ''/'' || max_properties::text from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgA')), 'aal2', 0), '1/3/1');
select pg_temp.is('overview: the plan price comes from the plan data',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select price_minor::text from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgB')), 'aal2', 0), '7000000');

-- ======================================================================= payments

select pg_temp.fails('payments: a stale MFA verification is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 5000000, current_date, ''transfer'')::text', pg_temp.ctx('orgA')), 'aal2', 3600),
  'mfa_reauthentication_required');
select pg_temp.fails('payments: zero amount is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 0, current_date, ''transfer'')::text', pg_temp.ctx('orgA')), 'aal2', 0), 'invalid_amount');
select pg_temp.fails('payments: a future date is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 5000000, current_date + 1, ''transfer'')::text', pg_temp.ctx('orgA')), 'aal2', 0), 'invalid_date');
select pg_temp.fails('payments: an unknown method is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 5000000, current_date, ''bitcoin'')::text', pg_temp.ctx('orgA')), 'aal2', 0), 'invalid_method');
select pg_temp.fails('payments: an unknown organization is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 5000000, current_date, ''transfer'')::text', gen_random_uuid()), 'aal2', 0), 'organization_not_found');

select pg_temp.is('payments: the first payment sets the paid-until date one month ahead',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 5000000, current_date, ''transfer'')::text', pg_temp.ctx('orgA')), 'aal2', 0),
  (current_date + interval '1 month')::date::text);
select pg_temp.is('payments: the organization is now up to date',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select payment_state from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgA')), 'aal2', 0), 'paid');
select pg_temp.is('payments: the dashboard counts one organization up to date and one unpaid',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select paid::text || ''/'' || unpaid::text from public.platform_dashboard()', 'aal2', 0), '1/1');
select pg_temp.is('payments: the dashboard shows what was collected',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select collected_30d_minor::text from public.platform_dashboard()', 'aal2', 0), '5000000');
select pg_temp.is('payments: paying ahead extends the current period',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 5000000, current_date, ''cash'')::text', pg_temp.ctx('orgA')), 'aal2', 0),
  (current_date + interval '2 months')::date::text);
select pg_temp.is('payments: the history lists both entries',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select count(*)::text from public.platform_organization_payments(%L)', pg_temp.ctx('orgA')), 'aal2', 0), '2');
select pg_temp.is('payments: the last payment date shows in the overview',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select last_payment_on::text from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgA')), 'aal2', 0),
  current_date::text);

-- A period that ended makes the organization overdue.
select pg_temp.succeeds('overdue: fixture moves the period end into the past', pg_temp.as_admin(format(
  'update public.subscriptions set current_period_start = current_date - 33, current_period_end = current_date - 3 where organization_id = %L returning ''x''', pg_temp.ctx('orgA'))));
select pg_temp.is('overdue: an ended period shows as overdue',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select payment_state from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgA')), 'aal2', 0), 'overdue');
select pg_temp.is('overdue: late payment starts a new period from the payment date',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 5000000, current_date, ''transfer'')::text', pg_temp.ctx('orgA')), 'aal2', 0),
  (current_date + interval '1 month')::date::text);

-- A suspended organization does not count as owing money.
select pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_set_organization_status(%L, ''suspended'')::text', pg_temp.ctx('orgB')), 'aal2', 0);
select pg_temp.is('suspended: the state is inactive',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select payment_state from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgB')), 'aal2', 0), 'inactive');
select pg_temp.is('suspended: expected income drops the suspended organization',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select expected_monthly_minor::text from public.platform_dashboard()', 'aal2', 0), '5000000');

-- ============================================================== private notes

select pg_temp.fails('notes: a verification older than 30 minutes cannot save notes',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_save_notes(%L, ''x'')::text', pg_temp.ctx('orgA')), 'aal2', 2400), 'mfa_reauthentication_required');
select pg_temp.fails('notes: an organization owner cannot save platform notes',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format('select public.platform_save_notes(%L, ''x'')::text', pg_temp.ctx('orgA')), 'aal2', 0), 'forbidden');
select pg_temp.fails('notes: nobody writes to the table directly, not even the platform owner',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('insert into public.platform_organization_notes (organization_id, notes) values (%L, ''x'') returning ''x''', pg_temp.ctx('orgA')), 'aal2', 0), 'permission denied');
select pg_temp.succeeds('notes: the platform owner saves a note with a fresh code',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_save_notes(%L, ''Alta pagada'')::text', pg_temp.ctx('orgA')), 'aal2', 0));
select pg_temp.is('notes: the platform owner reads it back',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select notes from public.platform_organization_notes where organization_id = %L', pg_temp.ctx('orgA')), 'aal2', 0), 'Alta pagada');
select pg_temp.succeeds('notes: saving again updates the same note',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_save_notes(%L, ''Alta pagada, viene del tio'')::text', pg_temp.ctx('orgA')), 'aal2', 0));
select pg_temp.is('notes: one row per organization',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select count(*)::text from public.platform_organization_notes', 'aal2', 0), '1');
select pg_temp.is('notes: the organization owner cannot read the platform notes',
  pg_temp.as_user(pg_temp.ctx('uA'), 'select count(*)::text from public.platform_organization_notes', 'aal2', 0), '0');
select pg_temp.is('notes: another organization cannot read them either',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.platform_organization_notes'), '0');
select pg_temp.is('notes: the platform owner without MFA sees none',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select count(*)::text from public.platform_organization_notes', 'aal1'), '0');
select pg_temp.fails('notes: anonymous visitors have no access',
  pg_temp.as_anon('select count(*)::text from public.platform_organization_notes'), 'permission denied');
select pg_temp.fails('notes: a note longer than 2000 characters is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_save_notes(%L, repeat(''a'', 2001))::text', pg_temp.ctx('orgA')), 'aal2', 0), 'notes_too_long');
select pg_temp.fails('notes: an unknown organization is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_save_notes(%L, ''x'')::text', gen_random_uuid()), 'aal2', 0), 'organization_not_found');

-- ===================================================== fresh code on every payment

select pg_temp.fails('fresh code: recording a payment 40 minutes after the code is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_record_payment(%L, 5000000, current_date, ''transfer'')::text', pg_temp.ctx('orgB')), 'aal2', 2400),
  'mfa_reauthentication_required');
select pg_temp.succeeds('fresh code: a code from 20 minutes ago still covers saving notes',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_save_notes(%L, ''Alta pagada, viene del tio'')::text', pg_temp.ctx('orgA')), 'aal2', 1200));
select pg_temp.fails('fresh code: reversing a payment 2 minutes after the code is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_reverse_payment(%L)::text', gen_random_uuid()), 'aal2', 120),
  'mfa_reauthentication_required');

-- ================================================================== reversals

-- Organization B starts with no payments (it was suspended above): reactivate, then pay and reverse.
select pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_set_organization_status(%L, ''active'')::text', pg_temp.ctx('orgB')), 'aal2', 0);
select pg_temp.put('payB1', pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_record_payment(%L, 7000000, current_date, ''transfer'')::text', pg_temp.ctx('orgB')), 'aal2', 0));
select pg_temp.put('payIdB1', pg_temp.as_admin(
  format('select id::text from public.subscription_payments where organization_id = %L and reverses_id is null', pg_temp.ctx('orgB'))));
select pg_temp.is('reversal: before reversing, the organization is up to date',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select payment_state from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgB')), 'aal2', 0), 'paid');

select pg_temp.fails('reversal: an organization owner cannot reverse a payment',
  pg_temp.as_user(pg_temp.ctx('uB'),
    format('select public.platform_reverse_payment(%L)::text', pg_temp.ctx('payIdB1')), 'aal2', 0), 'forbidden');
select pg_temp.fails('reversal: an unknown payment is rejected',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_reverse_payment(%L)::text', gen_random_uuid()), 'aal2', 0), 'payment_not_found');
select pg_temp.succeeds('reversal: the platform owner reverses the only payment',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select coalesce(public.platform_reverse_payment(%L)::text, ''none'')', pg_temp.ctx('payIdB1')), 'aal2', 0));
select pg_temp.is('reversal: with no valid payment left the organization shows as unpaid',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select payment_state from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgB')), 'aal2', 0), 'unpaid');
select pg_temp.is('reversal: the paid-until date is cleared',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select coalesce(period_end::text, ''none'') from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgB')), 'aal2', 0), 'none');
select pg_temp.is('reversal: the last payment date ignores the reversed payment',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select coalesce(last_payment_on::text, ''none'') from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgB')), 'aal2', 0), 'none');
select pg_temp.is('reversal: the history keeps the original and adds the reversal',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select count(*)::text from public.platform_organization_payments(%L)', pg_temp.ctx('orgB')), 'aal2', 0), '2');
select pg_temp.is('reversal: the original shows as reversed',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select (reversed_on is not null)::text from public.platform_organization_payments(%L) where id = %L', pg_temp.ctx('orgB'), pg_temp.ctx('payIdB1')), 'aal2', 0), 'true');
select pg_temp.fails('reversal: a payment cannot be reversed twice',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_reverse_payment(%L)::text', pg_temp.ctx('payIdB1')), 'aal2', 0), 'payment_already_reversed');
select pg_temp.fails('reversal: a reversal cannot itself be reversed',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_reverse_payment(id)::text from public.subscription_payments where organization_id = %L and reverses_id is not null', pg_temp.ctx('orgB')), 'aal2', 0),
  'payment_is_reversal');
select pg_temp.is('reversal: collected money counts only valid payments of organization A and ignores the reversed one of B',
  pg_temp.as_user(pg_temp.ctx('uP'), 'select collected_30d_minor::text from public.platform_dashboard()', 'aal2', 0), '15000000');
select pg_temp.fails('reversal: payments cannot be edited through the API',
  pg_temp.as_user(pg_temp.ctx('uP'),
    'update public.subscription_payments set amount_minor = 1 returning ''x''', 'aal2', 0), 'permission denied');
select pg_temp.fails('reversal: payments cannot be deleted through the API',
  pg_temp.as_user(pg_temp.ctx('uP'),
    'delete from public.subscription_payments returning ''x''', 'aal2', 0), 'permission denied');

-- With two payments, reversing one moves the date back one month and keeps the other valid.
select pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_record_payment(%L, 7000000, current_date, ''cash'')::text', pg_temp.ctx('orgB')), 'aal2', 0);
select pg_temp.as_user(pg_temp.ctx('uP'),
  format('select public.platform_record_payment(%L, 7000000, current_date, ''cash'')::text', pg_temp.ctx('orgB')), 'aal2', 0);
select pg_temp.is('reversal: two valid payments put the date two months ahead',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select period_end::text from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgB')), 'aal2', 0),
  (current_date + interval '2 months')::date::text);
select pg_temp.succeeds('reversal: reverse one of the two',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select public.platform_reverse_payment((select id from public.subscription_payments where organization_id = %L and reverses_id is null and not exists (select 1 from public.subscription_payments r where r.reverses_id = subscription_payments.id) limit 1))::text', pg_temp.ctx('orgB')), 'aal2', 0));
select pg_temp.is('reversal: the date goes back one month and the organization stays up to date',
  pg_temp.as_user(pg_temp.ctx('uP'),
    format('select period_end::text || ''/'' || payment_state from public.platform_organizations_overview() where organization_id = %L', pg_temp.ctx('orgB')), 'aal2', 0),
  (current_date + interval '1 month')::date::text || '/paid');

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
