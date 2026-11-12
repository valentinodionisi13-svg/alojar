-- Phase 3 database tests: guests, bookings, price quotes, status changes.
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
  $q$select public.platform_create_organization('Org A', 'org-a-p3', 'starter')::text$q$, 'aal2', 0));
select pg_temp.put('orgB', pg_temp.as_user(pg_temp.ctx('uP'),
  $q$select public.platform_create_organization('Org B', 'org-b-p3', 'professional')::text$q$, 'aal2', 0));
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
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Cabanas A'', ''cabanas-a'') returning id::text', pg_temp.ctx('orgA'))));
select pg_temp.put('pB', pg_temp.as_user(pg_temp.ctx('uB'),
  format('insert into public.properties (organization_id, name, slug) values (%L, ''Hotel B'', ''hotel-b'') returning id::text', pg_temp.ctx('orgB'))));
select pg_temp.succeeds('fixtures: property A', pg_temp.ctx('pA'));
select pg_temp.succeeds('fixtures: property B', pg_temp.ctx('pB'));

-- ========================================================= types and rates

select pg_temp.put('tA', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Cabana', 'individual', 4) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.put('tPool', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind, max_guests)
            values (%L, %L, 'Doble', 'pooled', 2) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'))));
select pg_temp.put('tB', pg_temp.as_user(pg_temp.ctx('uB'),
  format($q$insert into public.unit_types (organization_id, property_id, name, kind)
            values (%L, %L, 'Suite', 'individual') returning id::text$q$, pg_temp.ctx('orgB'), pg_temp.ctx('pB'))));
select pg_temp.put('c1', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name)
            values (%L, %L, %L, 'Cabana 1') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.put('c2', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.units (organization_id, property_id, unit_type_id, name)
            values (%L, %L, %L, 'Cabana 2') returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA'))));
select pg_temp.as_user(pg_temp.ctx('uD'), format('select public.set_pooled_quota(%L, 2)::text', pg_temp.ctx('tPool')));

-- Cabana: base 10000/night; season [today+10, today+14) at 20000 with 2 nights minimum.
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor)
            values (%L, %L, %L, 'Base', 10000) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, period, price_minor, min_nights)
            values (%L, %L, %L, 'Alta', daterange(current_date + 10, current_date + 14), 20000, 2) returning id::text$q$,
         pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tA')));
select pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor)
            values (%L, %L, %L, 'Base', 5000) returning id::text$q$, pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('tPool')));
select pg_temp.as_user(pg_temp.ctx('uB'),
  format($q$insert into public.rates (organization_id, property_id, unit_type_id, name, price_minor)
            values (%L, %L, %L, 'Base', 1) returning id::text$q$, pg_temp.ctx('orgB'), pg_temp.ctx('pB'), pg_temp.ctx('tB')));

-- ================================================================== quotes

select pg_temp.is('quote: two base nights',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select (public.quote_stay(%L, current_date + 1, current_date + 3) ->> 'total_minor')$q$, pg_temp.ctx('tA'))), '20000');
select pg_temp.is('quote: nights before and inside a season are priced one by one',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select (public.quote_stay(%L, current_date + 8, current_date + 12) ->> 'total_minor')$q$, pg_temp.ctx('tA'))), '60000');
select pg_temp.is('quote: the check-out day is not charged',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select (public.quote_stay(%L, current_date + 13, current_date + 15) ->> 'total_minor')$q$, pg_temp.ctx('tA'))), '30000');
select pg_temp.is('quote: reports free units',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select (public.quote_stay(%L, current_date + 1, current_date + 3) ->> 'free_units')$q$, pg_temp.ctx('tA'))), '2');
select pg_temp.is('quote: currency comes from the rate',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select (public.quote_stay(%L, current_date + 1, current_date + 3) ->> 'currency')$q$, pg_temp.ctx('tA'))), 'ARS');
select pg_temp.fails('quote: another organization is refused',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.quote_stay(%L, current_date + 1, current_date + 3)::text$q$, pg_temp.ctx('tA'))), 'forbidden');
select pg_temp.fails('quote: anonymous is refused',
  pg_temp.as_anon(format($q$select public.quote_stay(%L, current_date + 1, current_date + 3)::text$q$, pg_temp.ctx('tA'))), 'permission denied');
select pg_temp.fails('quote: a type without a rate cannot be quoted',
  pg_temp.as_admin(format($q$select public.quote_stay(%L, current_date + 1, current_date + 3)::text$q$, pg_temp.ctx('tA'))), 'forbidden');

-- ================================================================ creating

select pg_temp.put('b1', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.create_booking(%L, current_date + 1, current_date + 3, 2, 'Ana Perez', '+54 9 11 5555-0001', 'ANA@Example.com', 'llega tarde')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.succeeds('create: a receptionist books a stay', pg_temp.ctx('b1'));
select pg_temp.is('create: the total is the sum of nights',
  (select total_minor::text from public.bookings where id = pg_temp.ctx('b1')::uuid), '20000');
select pg_temp.is('create: a new booking is confirmed',
  (select status from public.bookings where id = pg_temp.ctx('b1')::uuid), 'confirmed');
select pg_temp.is('create: the price is not marked as adjusted',
  (select price_adjusted::text from public.bookings where id = pg_temp.ctx('b1')::uuid), 'false');
select pg_temp.is('create: every night is recorded',
  (select count(*)::text from public.booking_nights where booking_id = pg_temp.ctx('b1')::uuid), '2');
select pg_temp.is('create: the night prices add up to the total',
  (select sum(price_minor)::text from public.booking_nights where booking_id = pg_temp.ctx('b1')::uuid), '20000');
select pg_temp.is('create: the stay occupies the unit',
  (select count(*)::text from public.unit_occupancy where booking_id = pg_temp.ctx('b1')::uuid and kind = 'booking' and active), '1');
select pg_temp.is('create: the first free unit is chosen',
  (select u.name from public.bookings b join public.units u on u.id = b.unit_id where b.id = pg_temp.ctx('b1')::uuid), 'Cabana 1');
select pg_temp.is('create: the code has six characters',
  (select (code ~ '^[A-Z2-9]{6}$')::text from public.bookings where id = pg_temp.ctx('b1')::uuid), 'true');
select pg_temp.is('create: the guest email is stored in lower case',
  (select g.email from public.bookings b join public.guests g on g.id = b.guest_id where b.id = pg_temp.ctx('b1')::uuid), 'ana@example.com');
select pg_temp.is('create: the creator is recorded',
  (select created_by::text from public.bookings where id = pg_temp.ctx('b1')::uuid), pg_temp.ctx('uR'));

select pg_temp.put('b2', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.create_booking(%L, current_date + 1, current_date + 3, 1, 'Beto Gomez', '1155550002')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.is('create: an overlapping stay moves to the next free unit',
  (select u.name from public.bookings b join public.units u on u.id = b.unit_id where b.id = pg_temp.ctx('b2')::uuid), 'Cabana 2');
select pg_temp.fails('create: no unit left for the same dates',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date + 2, current_date + 4, 1, 'Carla', '1155550003')::text$q$, pg_temp.ctx('tA'))),
  'no_availability');
select pg_temp.succeeds('create: back-to-back stays share a unit (check-out day is free)',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date + 3, current_date + 5, 1, 'Dario', '1155550004')::text$q$, pg_temp.ctx('tA'))));

select pg_temp.fails('create: more guests than the type allows',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date + 20, current_date + 22, 5, 'Eva', '1155550005')::text$q$, pg_temp.ctx('tA'))),
  'too_many_guests');
select pg_temp.fails('create: a check-in in the past',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date - 3, current_date - 1, 1, 'Fede', '1155550006')::text$q$, pg_temp.ctx('tA'))),
  'check_in_in_past');
select pg_temp.fails('create: the season minimum of nights is enforced',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date + 10, current_date + 11, 1, 'Gus', '1155550007')::text$q$, pg_temp.ctx('tA'))),
  'min_nights:2');
select pg_temp.fails('create: check-out must come after check-in',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date + 20, current_date + 20, 1, 'Hugo', '1155550008')::text$q$, pg_temp.ctx('tA'))),
  'invalid_dates');
select pg_temp.fails('create: the guest needs a name',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date + 20, current_date + 22, 1, '  ', '1155550009')::text$q$, pg_temp.ctx('tA'))),
  'invalid_guest');
select pg_temp.fails('create: the guest needs a phone',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date + 20, current_date + 22, 1, 'Ines', '')::text$q$, pg_temp.ctx('tA'))),
  'invalid_guest');
select pg_temp.fails('create: a malformed email is rejected',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$select public.create_booking(%L, current_date + 20, current_date + 22, 1, 'Juan', '1155550010', 'not-an-email')::text$q$, pg_temp.ctx('tA'))),
  'email');
select pg_temp.is('create: a failed booking leaves no guest behind',
  (select count(*)::text from public.guests where full_name in ('Carla', 'Eva', 'Fede', 'Gus', 'Hugo', 'Ines', 'Juan')), '0');

select pg_temp.put('bAdj', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$select public.create_booking(%L, current_date + 30, current_date + 32, 2, 'Karina', '1155550011', null, null, null, 15000)::text$q$, pg_temp.ctx('tA'))));
select pg_temp.is('create: a manual total is kept',
  (select total_minor::text from public.bookings where id = pg_temp.ctx('bAdj')::uuid), '15000');
select pg_temp.is('create: a manual total is flagged as adjusted',
  (select price_adjusted::text from public.bookings where id = pg_temp.ctx('bAdj')::uuid), 'true');
select pg_temp.fails('create: a negative total is rejected',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_booking(%L, current_date + 40, current_date + 42, 2, 'Lola', '1155550012', null, null, null, -1)::text$q$, pg_temp.ctx('tA'))),
  'invalid_total');

select pg_temp.put('bPick', pg_temp.as_user(pg_temp.ctx('uD'),
  format($q$select public.create_booking(%L, current_date + 50, current_date + 52, 2, 'Mario', '1155550013', null, null, %L)::text$q$, pg_temp.ctx('tA'), pg_temp.ctx('c2'))));
select pg_temp.is('create: a chosen unit is honoured',
  (select unit_id::text from public.bookings where id = pg_temp.ctx('bPick')::uuid), pg_temp.ctx('c2'));
select pg_temp.fails('create: a chosen unit that is taken is refused',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_booking(%L, current_date + 51, current_date + 53, 2, 'Nora', '1155550014', null, null, %L)::text$q$, pg_temp.ctx('tA'), pg_temp.ctx('c2'))),
  'no_overlap');

-- ------------------------------------------------------- blocks and bookings

select pg_temp.fails('blocks: a unit with a booking cannot be blocked for the same dates',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_availability_block(%L, current_date + 1, current_date + 2, 'mantenimiento')::text$q$, pg_temp.ctx('c1'))),
  'no_overlap');
select pg_temp.succeeds('blocks: a block makes the unit unavailable to bookings',
  pg_temp.as_user(pg_temp.ctx('uD'),
    format($q$select public.create_availability_block(%L, current_date + 60, current_date + 63, 'pintura')::text$q$, pg_temp.ctx('c1'))));
select pg_temp.put('bBlk', pg_temp.as_user(pg_temp.ctx('uR'),
  format($q$select public.create_booking(%L, current_date + 61, current_date + 62, 1, 'Oscar', '1155550015')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.is('blocks: the booking skips the blocked unit',
  (select u.name from public.bookings b join public.units u on u.id = b.unit_id where b.id = pg_temp.ctx('bBlk')::uuid), 'Cabana 2');

-- ===================================================================== pooled

select pg_temp.succeeds('pooled: first booking',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.create_booking(%L, current_date + 5, current_date + 7, 2, 'Paula', '1155550016')::text$q$, pg_temp.ctx('tPool'))));
select pg_temp.succeeds('pooled: second booking fills the quota',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.create_booking(%L, current_date + 5, current_date + 7, 2, 'Quique', '1155550017')::text$q$, pg_temp.ctx('tPool'))));
select pg_temp.fails('pooled: a third booking has no slot left',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.create_booking(%L, current_date + 6, current_date + 8, 1, 'Rita', '1155550018')::text$q$, pg_temp.ctx('tPool'))),
  'no_availability');
select pg_temp.is('pooled: the quote shows no free slots',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select (public.quote_stay(%L, current_date + 5, current_date + 7) ->> 'free_units')$q$, pg_temp.ctx('tPool'))), '0');
select pg_temp.is('pooled: other dates are still free',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select (public.quote_stay(%L, current_date + 7, current_date + 9) ->> 'free_units')$q$, pg_temp.ctx('tPool'))), '2');

-- ================================================================ isolation

select pg_temp.fails('isolation: another organization cannot book my type',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.create_booking(%L, current_date + 70, current_date + 72, 1, 'Intruso', '1155550019')::text$q$, pg_temp.ctx('tA'))),
  'forbidden');
select pg_temp.is('isolation: organization B sees no bookings of A',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.bookings'), '0');
select pg_temp.is('isolation: organization B sees no nights of A',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.booking_nights'), '0');
select pg_temp.is('isolation: organization B sees no guests of A',
  pg_temp.as_user(pg_temp.ctx('uB'), 'select count(*)::text from public.guests'), '0');
select pg_temp.is('isolation: a receptionist reads the bookings of the organization',
  pg_temp.as_user(pg_temp.ctx('uR'), 'select (count(*) > 0)::text from public.bookings'), 'true');
select pg_temp.fails('isolation: another organization cannot cancel my booking',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.cancel_booking(%L)::text$q$, pg_temp.ctx('b1'))), 'forbidden');
select pg_temp.fails('isolation: another organization cannot check my guest in',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select public.set_booking_status(%L, 'checked_in')::text$q$, pg_temp.ctx('b1'))), 'forbidden');
select pg_temp.fails('isolation: anonymous cannot create bookings',
  pg_temp.as_anon(format($q$select public.create_booking(%L, current_date + 70, current_date + 72, 1, 'Anon', '1155550020')::text$q$, pg_temp.ctx('tA'))),
  'permission denied');
select pg_temp.fails('isolation: anonymous cannot read bookings',
  pg_temp.as_anon('select count(*)::text from public.bookings'), 'permission denied');
select pg_temp.fails('isolation: anonymous cannot read guests',
  pg_temp.as_anon('select count(*)::text from public.guests'), 'permission denied');

-- ----------------------------------------------- tables are written only by functions

select pg_temp.fails('writes: members cannot insert bookings directly',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format($q$insert into public.bookings (organization_id, property_id, unit_type_id, unit_id, guest_id, code, check_in, check_out, guests_count, total_minor, currency)
              select organization_id, property_id, unit_type_id, unit_id, guest_id, 'ZZZZZZ', current_date + 90, current_date + 91, 1, 1, 'ARS' from public.bookings limit 1 returning 'x'$q$)),
  'permission denied');
select pg_temp.fails('writes: members cannot update bookings directly',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$update public.bookings set total_minor = 1 where id = %L returning 'x'$q$, pg_temp.ctx('b1'))),
  'permission denied');
select pg_temp.fails('writes: members cannot delete bookings',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$delete from public.bookings where id = %L returning 'x'$q$, pg_temp.ctx('b1'))),
  'permission denied');
select pg_temp.fails('writes: members cannot touch booking nights',
  pg_temp.as_user(pg_temp.ctx('uA'), format($q$update public.booking_nights set price_minor = 1 where booking_id = %L returning 'x'$q$, pg_temp.ctx('b1'))),
  'permission denied');
select pg_temp.fails('writes: members cannot insert guests directly',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format($q$insert into public.guests (organization_id, full_name, phone) values (%L, 'X', '123') returning 'x'$q$, pg_temp.ctx('orgA'))),
  'permission denied');
select pg_temp.fails('writes: members cannot write occupancy directly',
  pg_temp.as_user(pg_temp.ctx('uA'),
    format($q$insert into public.unit_occupancy (organization_id, property_id, unit_id, stay, kind) values (%L, %L, %L, daterange(current_date + 99, current_date + 100), 'booking') returning 'x'$q$,
           pg_temp.ctx('orgA'), pg_temp.ctx('pA'), pg_temp.ctx('c1'))),
  'permission denied');
select pg_temp.succeeds('guests: a receptionist can correct a guest phone',
  pg_temp.as_user(pg_temp.ctx('uR'),
    format($q$update public.guests set phone = '1155559999' where id = (select guest_id from public.bookings where id = %L) returning 'x'$q$, pg_temp.ctx('b1'))));
select pg_temp.is('guests: the correction was saved',
  (select g.phone from public.bookings b join public.guests g on g.id = b.guest_id where b.id = pg_temp.ctx('b1')::uuid), '1155559999');
select pg_temp.is('guests: another organization cannot change them',
  pg_temp.as_user(pg_temp.ctx('uB'),
    format($q$with u as (update public.guests set phone = '0000000' where organization_id = %L returning 1) select count(*)::text from u$q$, pg_temp.ctx('orgA'))), '0');

-- ==================================================================== status

select pg_temp.fails('status: cannot check out before checking in',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.set_booking_status(%L, 'checked_out')::text$q$, pg_temp.ctx('b1'))), 'invalid_transition');
select pg_temp.fails('status: unknown states are refused',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.set_booking_status(%L, 'cancelled')::text$q$, pg_temp.ctx('b1'))), 'invalid_transition');
select pg_temp.succeeds('status: check in',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.set_booking_status(%L, 'checked_in')::text$q$, pg_temp.ctx('b1'))));
select pg_temp.is('status: check in is recorded',
  (select (status = 'checked_in' and checked_in_at is not null)::text from public.bookings where id = pg_temp.ctx('b1')::uuid), 'true');
select pg_temp.fails('status: cannot check in twice',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.set_booking_status(%L, 'checked_in')::text$q$, pg_temp.ctx('b1'))), 'invalid_transition');
select pg_temp.fails('status: a stay in progress cannot be cancelled',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.cancel_booking(%L)::text$q$, pg_temp.ctx('b1'))), 'invalid_transition');
select pg_temp.succeeds('status: check out',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.set_booking_status(%L, 'checked_out')::text$q$, pg_temp.ctx('b1'))));
select pg_temp.is('status: check out is recorded',
  (select (status = 'checked_out' and checked_out_at is not null)::text from public.bookings where id = pg_temp.ctx('b1')::uuid), 'true');
select pg_temp.fails('status: a finished stay cannot go back',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.set_booking_status(%L, 'checked_in')::text$q$, pg_temp.ctx('b1'))), 'invalid_transition');

-- ================================================================ cancelling

select pg_temp.fails('cancel: anonymous cannot cancel',
  pg_temp.as_anon(format($q$select public.cancel_booking(%L)::text$q$, pg_temp.ctx('b2'))), 'permission denied');
select pg_temp.succeeds('cancel: a receptionist cancels with a reason',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.cancel_booking(%L, 'el huesped avisó')::text$q$, pg_temp.ctx('b2'))));
select pg_temp.is('cancel: the booking is kept as cancelled',
  (select (status = 'cancelled' and cancelled_at is not null and cancel_reason = 'el huesped avisó')::text from public.bookings where id = pg_temp.ctx('b2')::uuid), 'true');
select pg_temp.is('cancel: the dates are freed',
  (select count(*)::text from public.unit_occupancy where booking_id = pg_temp.ctx('b2')::uuid and active), '0');
select pg_temp.is('cancel: the occupancy record is kept',
  (select count(*)::text from public.unit_occupancy where booking_id = pg_temp.ctx('b2')::uuid and released_at is not null), '1');
select pg_temp.is('cancel: the price breakdown is kept',
  (select count(*)::text from public.booking_nights where booking_id = pg_temp.ctx('b2')::uuid), '2');
select pg_temp.succeeds('cancel: the freed dates can be booked again',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.create_booking(%L, current_date + 1, current_date + 3, 1, 'Sofia', '1155550021')::text$q$, pg_temp.ctx('tA'))));
select pg_temp.fails('cancel: cannot cancel twice',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.cancel_booking(%L)::text$q$, pg_temp.ctx('b2'))), 'invalid_transition');
select pg_temp.fails('cancel: a cancelled booking cannot be checked in',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.set_booking_status(%L, 'checked_in')::text$q$, pg_temp.ctx('b2'))), 'invalid_transition');

-- =================================================== archiving and suspension

select pg_temp.fails('units: a unit with upcoming stays cannot be archived',
  pg_temp.as_admin(format($q$update public.units set archived_at = now() where id = %L returning 'x'$q$, pg_temp.ctx('c2'))),
  'unit_in_use');

update public.organizations set status = 'suspended' where id = pg_temp.ctx('orgA')::uuid;
select pg_temp.fails('suspended: no new bookings',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.create_booking(%L, current_date + 80, current_date + 82, 1, 'Tito', '1155550022')::text$q$, pg_temp.ctx('tA'))),
  'organization_suspended');
select pg_temp.fails('suspended: no cancellations',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$select public.cancel_booking(%L)::text$q$, pg_temp.ctx('bPick'))), 'organization_suspended');
update public.organizations set status = 'active' where id = pg_temp.ctx('orgA')::uuid;

-- ================================================================== audit

select pg_temp.is('audit: bookings are logged',
  (select (count(*) > 0)::text from public.audit_log where entity_type = 'bookings' and organization_id = pg_temp.ctx('orgA')::uuid), 'true');
select pg_temp.is('audit: guest names, phones and emails never reach the log',
  (select count(*)::text from public.audit_log
    where entity_type in ('guests', 'bookings')
      and (metadata::text ilike '%Ana Perez%' or metadata::text like '%5555-000%' or metadata::text like '%11555500%' or metadata::text ilike '%ana@example.com%' or metadata::text ilike '%llega tarde%')), '0');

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
