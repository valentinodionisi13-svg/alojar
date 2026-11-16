-- Phase 5 database tests: public sites, held bookings, payment settings, guest functions.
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

-- ================================================================== sites: who can edit
select pg_temp.fails('sites: a receptionist cannot create a site',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$insert into public.property_sites (organization_id, property_id, subdomain)
    values (%L, %L, 'cabanas-del-arroyo') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))), 'row-level security');
select pg_temp.fails('sites: another organization cannot create a site for this property',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$insert into public.property_sites (organization_id, property_id, subdomain)
    values (%L, %L, 'cabanas-robadas') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))), 'row-level security');
select pg_temp.fails('sites: a reserved subdomain is refused',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.property_sites (organization_id, property_id, subdomain)
    values (%L, %L, 'admin') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))), 'check');
select pg_temp.fails('sites: an unknown template is refused',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.property_sites (organization_id, property_id, subdomain, template)
    values (%L, %L, 'cabanas-del-arroyo', 'custom-code') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))), 'check');
select pg_temp.succeeds('sites: an administrator creates the site',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into public.property_sites (organization_id, property_id, subdomain)
    values (%L, %L, 'cabanas-del-arroyo') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.fails('sites: a subdomain is unique across organizations',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$insert into public.property_sites (organization_id, property_id, subdomain)
    values (%L, %L, 'cabanas-del-arroyo') returning id::text$q$, pg_temp.ctx('orgB'), pg_temp.ctx('pB'))), 'duplicate');
select pg_temp.succeeds('sites: the other organization makes its own',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$insert into public.property_sites (organization_id, property_id, subdomain, published)
    values (%L, %L, 'hotel-b', true) returning id::text$q$, pg_temp.ctx('orgB'), pg_temp.ctx('pB'))));
select pg_temp.is('sites: leak test, organization B sees only its own site',
  pg_temp.as_user(pg_temp.ctx('uB'), $q$select count(*)::text from public.property_sites$q$), '1');
select pg_temp.is('sites: leak test, organization A sees only its own site',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$select count(*)::text from public.property_sites where subdomain = 'hotel-b'$q$), '0');
select pg_temp.is('sites: a receptionist sees no site settings',
  pg_temp.as_user(pg_temp.ctx('uR'), $q$select count(*)::text from public.property_sites$q$), '0');
select pg_temp.fails('sites: anonymous cannot read the table',
  pg_temp.as_anon($q$select count(*)::text from public.property_sites$q$), 'permission denied');
select pg_temp.fails('sites: the organization cannot be changed',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$update public.property_sites set organization_id = %L where subdomain = 'cabanas-del-arroyo'$q$, pg_temp.ctx('orgB'))), 'permission denied');

-- ================================================================== guests see only published sites
select pg_temp.fails('public: an unpublished site does not exist for guests',
  pg_temp.as_anon($q$select public.site_content('cabanas-del-arroyo')::text$q$), 'site_not_found');
select pg_temp.fails('public: an unknown site does not exist',
  pg_temp.as_anon($q$select public.site_content('no-existe')::text$q$), 'site_not_found');
select pg_temp.succeeds('sites: the administrator publishes',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$update public.property_sites set published = true, content = '{"hero":{"title":"Hola"}}'::jsonb where subdomain = 'cabanas-del-arroyo' returning id::text$q$));
select pg_temp.is('public: a guest sees the property name',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')) -> 'property' ->> 'name'$q$), 'Cabanas A');
select pg_temp.is('public: a guest gets the saved content',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')) -> 'content' -> 'hero' ->> 'title'$q$), 'Hola');
select pg_temp.is('public: the unit types are listed with the base price',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')) -> 'unit_types' -> 0 ->> 'from_price_minor'$q$), '10000');
select pg_temp.is('public: no payment way is offered yet',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')) -> 'payment' ->> 'transfer'$q$), 'false');
select pg_temp.is('public: the transfer alias is not part of the site content',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')::text like '%alias%')::text$q$), 'false');
select pg_temp.is('public: a site shows nothing of another organization',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')::text like '%Habitacion%')::text$q$), 'false');

-- ================================================================== quote
select pg_temp.is('quote: total for three nights',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date + 20, current_date + 23) ->> 'total_minor'$q$, pg_temp.ctx('tA'))), '30000');
select pg_temp.is('quote: the deposit is 30 percent by default',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date + 20, current_date + 23) ->> 'due_now_minor'$q$, pg_temp.ctx('tA'))), '9000');
select pg_temp.is('quote: both cabins are free',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date + 20, current_date + 23) ->> 'free_units'$q$, pg_temp.ctx('tA'))), '2');
select pg_temp.fails('quote: a past date is refused',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date - 2, current_date + 1)::text$q$, pg_temp.ctx('tA'))), 'check_in_in_past');
select pg_temp.fails('quote: reversed dates are refused',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date + 23, current_date + 20)::text$q$, pg_temp.ctx('tA'))), 'invalid_dates');
select pg_temp.fails('quote: a unit type of another organization is not reachable',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date + 20, current_date + 23)::text$q$, pg_temp.ctx('tB'))), 'unit_not_available');

-- ================================================================== payment settings
select pg_temp.fails('settings: an administrator cannot change them',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$select public.save_payment_settings(true, false, null, null, 'deposit', 24)::text$q$), 'forbidden');
select pg_temp.fails('settings: transfer needs an alias and a WhatsApp number',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.save_payment_settings(true, true, null, null, 'deposit', 24)::text$q$), 'transfer_needs_alias_and_whatsapp');
select pg_temp.fails('settings: an invalid hold time is refused',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.save_payment_settings(true, false, null, null, 'deposit', 500)::text$q$), 'invalid_settings');
select pg_temp.fails('settings: an invalid charge mode is refused',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.save_payment_settings(true, false, null, null, 'half', 24)::text$q$), 'invalid_settings');
select pg_temp.fails('settings: a malformed alias is refused by the table',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.save_payment_settings(true, true, 'mi alias!', '5491155550000', 'deposit', 24)::text$q$), 'check');
select pg_temp.succeeds('settings: the owner enables transfer',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.save_payment_settings(true, true, 'arroyo.cabanas', '+54 9 11 5555-0000', 'deposit', 24)::text$q$));
select pg_temp.is('settings: the WhatsApp number is stored as digits',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select whatsapp_phone from public.payment_settings$q$), '5491155550000');
select pg_temp.is('settings: an administrator cannot read them',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$select count(*)::text from public.payment_settings$q$), '0');
select pg_temp.is('settings: leak test, another organization sees nothing',
  pg_temp.as_user(pg_temp.ctx('uB'), $q$select count(*)::text from public.payment_settings$q$), '0');
select pg_temp.fails('settings: anonymous cannot read the table',
  pg_temp.as_anon($q$select count(*)::text from public.payment_settings$q$), 'permission denied');
select pg_temp.is('public: the site now offers transfer',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')) -> 'payment' ->> 'transfer'$q$), 'true');
select pg_temp.is('public: Mercado Pago is not offered without a connected account',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')) -> 'payment' ->> 'mercadopago'$q$), 'false');

-- ================================================================== guest creates a held booking
select pg_temp.fails('booking: Mercado Pago is refused when no account is connected',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 20, current_date + 23, 2, 'Lucia Fernandez', '1155550101', 'lucia@test.invalid', 'mercadopago')::text$q$, pg_temp.ctx('tA'))), 'method_not_accepted');
select pg_temp.fails('booking: an unknown method is refused',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 20, current_date + 23, 2, 'Lucia Fernandez', '1155550101', null, 'cash')::text$q$, pg_temp.ctx('tA'))), 'invalid_method');
select pg_temp.fails('booking: too many guests are refused',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 20, current_date + 23, 9, 'Lucia Fernandez', '1155550101', null, 'transfer')::text$q$, pg_temp.ctx('tA'))), 'too_many_guests');
select pg_temp.fails('booking: a malformed email is refused',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 20, current_date + 23, 2, 'Lucia Fernandez', '1155550101', 'no-es-email', 'transfer')::text$q$, pg_temp.ctx('tA'))), 'invalid_guest');
select pg_temp.fails('booking: a unit type of another organization is refused',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 20, current_date + 23, 2, 'Lucia Fernandez', '1155550101', null, 'transfer')::text$q$, pg_temp.ctx('tB'))), 'unit_not_available');
select pg_temp.put('h1', pg_temp.as_admin(format(
  $q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 20, current_date + 23, 2, 'Lucia Fernandez', '1155550101', 'Lucia@Test.invalid', 'transfer')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.succeeds('booking: a guest holds dates by transfer', pg_temp.ctx('h1'));
select pg_temp.put('h1id', (pg_temp.ctx('h1')::jsonb ->> 'booking_id'));
select pg_temp.is('booking: it waits for payment', (select status from public.bookings where id = pg_temp.ctx('h1id')::uuid), 'pending_payment');
select pg_temp.is('booking: it comes from the site', (select source from public.bookings where id = pg_temp.ctx('h1id')::uuid), 'site');
select pg_temp.is('booking: the amount due is the deposit', pg_temp.ctx('h1')::jsonb ->> 'due_now_minor', '9000');
select pg_temp.is('booking: the transfer data comes back to the guest', pg_temp.ctx('h1')::jsonb -> 'transfer' ->> 'alias', 'arroyo.cabanas');
select pg_temp.is('booking: a transfer holds for the hours the owner chose',
  (select round(extract(epoch from (hold_expires_at - now())) / 3600)::text from public.bookings where id = pg_temp.ctx('h1id')::uuid), '24');
select pg_temp.is('booking: the dates are held in the occupancy table',
  (select count(*)::text from public.unit_occupancy where booking_id = pg_temp.ctx('h1id')::uuid and active), '1');
select pg_temp.is('booking: the email is stored in lower case',
  (select g.email from public.guests g join public.bookings b on b.guest_id = g.id where b.id = pg_temp.ctx('h1id')::uuid), 'lucia@test.invalid');
select pg_temp.is('booking: the receptionist sees it in the panel',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select status from public.bookings where id = %L$q$, pg_temp.ctx('h1id'))), 'pending_payment');
select pg_temp.is('booking: another organization does not',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select count(*)::text from public.bookings where id = %L$q$, pg_temp.ctx('h1id'))), '0');
select pg_temp.fails('booking: anonymous cannot read bookings',
  pg_temp.as_anon($q$select count(*)::text from public.bookings$q$), 'permission denied');
select pg_temp.is('booking: the quote now shows one cabin left',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date + 20, current_date + 23) ->> 'free_units'$q$, pg_temp.ctx('tA'))), '1');
select pg_temp.put('h2', pg_temp.as_admin(format(
  $q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 20, current_date + 23, 2, 'Marcos Diaz', '1155550202', null, 'transfer')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.succeeds('booking: a second guest takes the other cabin', pg_temp.ctx('h2'));
select pg_temp.fails('booking: a third guest finds nothing free',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 21, current_date + 22, 2, 'Eva Lopez', '1155550303', null, 'transfer')::text$q$, pg_temp.ctx('tA'))), 'no_availability');
select pg_temp.is('booking: a guest phone never reaches the audit log',
  (select count(*)::text from public.audit_log where entity_type in ('guests', 'bookings') and metadata::text like '%1155550101%'), '0');

-- limits against holding dates without paying
select pg_temp.succeeds('limit: the same phone holds a second set of dates',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 40, current_date + 42, 2, 'Lucia Fernandez', '1155550101', null, 'transfer')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.fails('limit: a third hold from the same phone is refused',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 50, current_date + 52, 2, 'Lucia Fernandez', '1155550101', null, 'transfer')::text$q$, pg_temp.ctx('tA'))), 'too_many_holds');

-- ================================================================== confirm a transfer
select pg_temp.fails('confirm: anonymous cannot confirm',
  pg_temp.as_anon(format($q$select public.confirm_transfer_payment(%L, 9000, 'comprobante')::text$q$, pg_temp.ctx('h1id'))), 'permission denied');
select pg_temp.fails('confirm: another organization cannot confirm',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.confirm_transfer_payment(%L, 9000, 'x')::text$q$, pg_temp.ctx('h1id'))), 'forbidden');
select pg_temp.fails('confirm: an amount above the total is refused',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.confirm_transfer_payment(%L, 30001, 'x')::text$q$, pg_temp.ctx('h1id'))), 'invalid_amount');
select pg_temp.fails('confirm: a zero amount is refused',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.confirm_transfer_payment(%L, 0, 'x')::text$q$, pg_temp.ctx('h1id'))), 'invalid_amount');
select pg_temp.succeeds('confirm: the receptionist confirms with the receipt amount',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.confirm_transfer_payment(%L, 9000, 'comprobante WhatsApp')::text$q$, pg_temp.ctx('h1id'))));
select pg_temp.is('confirm: the booking is confirmed', (select status from public.bookings where id = pg_temp.ctx('h1id')::uuid), 'confirmed');
select pg_temp.is('confirm: the hold is cleared', (select (hold_expires_at is null)::text from public.bookings where id = pg_temp.ctx('h1id')::uuid), 'true');
select pg_temp.is('confirm: the payment is recorded as a transfer',
  (select method || ':' || amount_minor::text from public.payments where booking_id = pg_temp.ctx('h1id')::uuid), 'transfer:9000');
select pg_temp.fails('confirm: it cannot be confirmed twice',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.confirm_transfer_payment(%L, 9000, 'x')::text$q$, pg_temp.ctx('h1id'))), 'invalid_transition');
select pg_temp.is('confirm: the dates stay occupied after confirming',
  (select count(*)::text from public.unit_occupancy where booking_id = pg_temp.ctx('h1id')::uuid and active), '1');

-- ================================================================== expiry
select pg_temp.put('h2id', (pg_temp.ctx('h2')::jsonb ->> 'booking_id'));
update public.bookings set hold_expires_at = now() - interval '1 minute' where id = pg_temp.ctx('h2id')::uuid;
select pg_temp.is('expiry: a guest quote releases the expired hold',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date + 20, current_date + 23) ->> 'free_units'$q$, pg_temp.ctx('tA'))), '1');
select pg_temp.is('expiry: the booking is cancelled with its reason',
  (select status || ':' || cancel_reason from public.bookings where id = pg_temp.ctx('h2id')::uuid), 'cancelled:hold_expired');
select pg_temp.is('expiry: the occupancy is released',
  (select count(*)::text from public.unit_occupancy where booking_id = pg_temp.ctx('h2id')::uuid and active), '0');
select pg_temp.fails('expiry: an expired booking cannot be confirmed',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.confirm_transfer_payment(%L, 9000, 'x')::text$q$, pg_temp.ctx('h2id'))), 'hold_expired');
select pg_temp.succeeds('expiry: the released cabin can be booked again',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 20, current_date + 23, 2, 'Eva Lopez', '1155550303', null, 'transfer')::text$q$, pg_temp.ctx('tA'))));

-- the panel also finds expired holds released
select pg_temp.put('h3', pg_temp.as_admin(format(
  $q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 60, current_date + 62, 2, 'Nora Sosa', '1155550404', null, 'transfer')::text$q$, pg_temp.ctx('tA'))));
update public.bookings set hold_expires_at = now() - interval '1 minute' where id = (pg_temp.ctx('h3')::jsonb ->> 'booking_id')::uuid;
update public.bookings set hold_expires_at = now() - interval '1 minute'
 where status = 'pending_payment' and check_in = current_date + 60 and id <> (pg_temp.ctx('h3')::jsonb ->> 'booking_id')::uuid;
select pg_temp.succeeds('expiry: the panel books dates whose hold ran out',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.create_booking(%L, current_date + 60, current_date + 62, 2, 'Ana Perez', '1155550001')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.fails('expiry: anonymous cannot run the cleanup job',
  pg_temp.as_anon($q$select public.expire_held_bookings()::text$q$), 'permission denied');
select pg_temp.fails('expiry: a signed-in user cannot run the cleanup job',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.expire_held_bookings()::text$q$), 'permission denied');
select pg_temp.succeeds('expiry: the service role runs the cleanup job',
  pg_temp.as_service($q$select public.expire_held_bookings()::text$q$));

-- ================================================================== cancel a held booking, Mercado Pago, full charge
select pg_temp.put('h4', pg_temp.as_admin(format(
  $q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 80, current_date + 82, 2, 'Pablo Rios', '1155550505', null, 'transfer')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.succeeds('cancel: the receptionist cancels a held booking',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.cancel_booking(%L, 'comprobante falso')::text$q$, (pg_temp.ctx('h4')::jsonb ->> 'booking_id'))));
select pg_temp.is('cancel: its dates are free again',
  (select count(*)::text from public.unit_occupancy where booking_id = (pg_temp.ctx('h4')::jsonb ->> 'booking_id')::uuid and active), '0');

select pg_temp.succeeds('mercadopago: the owner connects an account',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.connect_payment_account('222', 'enc-a', 'enc-r', now() + interval '180 days', false)::text$q$));
select pg_temp.is('mercadopago: the site offers it once connected',
  pg_temp.as_anon($q$select (public.site_content('cabanas-del-arroyo')) -> 'payment' ->> 'mercadopago'$q$), 'true');
select pg_temp.put('h5', pg_temp.as_admin(format(
  $q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 90, current_date + 92, 2, 'Sofia Paz', '1155550606', null, 'mercadopago')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.succeeds('mercadopago: a guest holds dates for payment', pg_temp.ctx('h5'));
select pg_temp.is('mercadopago: it holds 30 minutes',
  (select round(extract(epoch from (hold_expires_at - now())) / 60)::text from public.bookings where id = (pg_temp.ctx('h5')::jsonb ->> 'booking_id')::uuid), '30');
select pg_temp.is('mercadopago: no transfer data is returned',
  pg_temp.ctx('h5')::jsonb ->> 'transfer', null);
select pg_temp.fails('mercadopago: a transfer booking cannot be confirmed by hand when it was meant for Mercado Pago',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.confirm_transfer_payment(%L, 6000, 'x')::text$q$, (pg_temp.ctx('h5')::jsonb ->> 'booking_id'))), 'invalid_transition');
select pg_temp.succeeds('settings: the owner turns Mercado Pago off and charges the full amount',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.save_payment_settings(false, true, 'arroyo.cabanas', '5491155550000', 'full', 48)::text$q$));
select pg_temp.fails('booking: Mercado Pago is refused when the owner turned it off',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 100, current_date + 102, 2, 'Sofia Paz', '1155550707', null, 'mercadopago')::text$q$, pg_temp.ctx('tA'))), 'method_not_accepted');
select pg_temp.is('quote: with full charge the amount due is the total',
  pg_temp.as_anon(format($q$select public.site_quote('cabanas-del-arroyo', %L, current_date + 100, current_date + 102) ->> 'due_now_minor'$q$, pg_temp.ctx('tA'))), '20000');

-- a property with no deposit and deposit mode cannot take bookings online
select pg_temp.succeeds('settings: back to deposit mode',
  pg_temp.as_user(pg_temp.ctx('uA'), $q$select public.save_payment_settings(false, true, 'arroyo.cabanas', '5491155550000', 'deposit', 24)::text$q$));
update public.properties set deposit_percent = 0 where id = pg_temp.ctx('pA')::uuid;
select pg_temp.fails('booking: a zero deposit cannot be charged online',
  pg_temp.as_admin(format($q$select public.site_create_booking('cabanas-del-arroyo', %L, current_date + 100, current_date + 102, 2, 'Sofia Paz', '1155550707', null, 'transfer')::text$q$, pg_temp.ctx('tA'))), 'no_deposit_configured');
update public.properties set deposit_percent = 30 where id = pg_temp.ctx('pA')::uuid;

-- ================================================================== suspended organization closes its site
update public.organizations set status = 'suspended' where id = pg_temp.ctx('orgA')::uuid;
select pg_temp.fails('public: a suspended organization closes its site',
  pg_temp.as_anon($q$select public.site_content('cabanas-del-arroyo')::text$q$), 'site_not_found');
update public.organizations set status = 'active' where id = pg_temp.ctx('orgA')::uuid;

-- ================================================================== audit
select pg_temp.is('audit: site changes are logged',
  (select (count(*) > 0)::text from public.audit_log where entity_type = 'property_sites' and organization_id = pg_temp.ctx('orgA')::uuid), 'true');
select pg_temp.is('audit: payment settings never expose an amount',
  (select count(*)::text from public.audit_log where entity_type = 'payments' and metadata::text like '%amount_minor%'), '0');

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
