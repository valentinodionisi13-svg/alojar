-- Phase 5 database tests: logo and photo storage policies (ADR 0021).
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

-- ================================================================ storage policies
select pg_temp.put('objA', pg_temp.ctx('orgA') || '/site/logo.jpg');
select pg_temp.put('objB', pg_temp.ctx('orgB') || '/site/logo.jpg');

select pg_temp.succeeds('media: the bucket exists and is public',
  pg_temp.as_admin($q$select case when exists (select 1 from storage.buckets where id = 'site-media' and public) then 'ok' else null end$q$));
select pg_temp.succeeds('media: an administrator uploads into their own organization folder',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into storage.objects (bucket_id, name, metadata) values ('site-media', %L, '{"size": 2000}') returning id::text$q$, pg_temp.ctx('objA'))));
select pg_temp.fails('media: a receptionist cannot upload',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$insert into storage.objects (bucket_id, name, metadata) values ('site-media', %L, '{"size": 1}') returning id::text$q$, pg_temp.ctx('orgA') || '/site/x.jpg')), 'row-level security');
select pg_temp.fails('media: an administrator cannot upload into another organization folder',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$insert into storage.objects (bucket_id, name, metadata) values ('site-media', %L, '{"size": 1}') returning id::text$q$, pg_temp.ctx('objB'))), 'row-level security');
select pg_temp.fails('media: a path without an organization folder is refused',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$insert into storage.objects (bucket_id, name, metadata) values ('site-media', 'loose.jpg', '{"size": 1}') returning id::text$q$), 'row-level security');
select pg_temp.succeeds('media: organization B uploads into its own folder',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$insert into storage.objects (bucket_id, name, metadata) values ('site-media', %L, '{"size": 3000}') returning id::text$q$, pg_temp.ctx('objB'))));
select pg_temp.is('media: another organization cannot see the files',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$select count(*)::text from storage.objects where name = %L$q$, pg_temp.ctx('objA'))), '0');
select pg_temp.is('media: another organization cannot delete the files',
  pg_temp.as_user(pg_temp.ctx('uB'), format($q$with d as (delete from storage.objects where name = %L returning 1) select count(*)::text from d$q$, pg_temp.ctx('objA'))), '0');
select pg_temp.is('media: a receptionist cannot delete the files',
  pg_temp.as_user(pg_temp.ctx('uR'), format($q$with d as (delete from storage.objects where name = %L returning 1) select count(*)::text from d$q$, pg_temp.ctx('objA'))), '0');
select pg_temp.is('media: the quota counts only the organization own files',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$select (public.site_media_quota() ->> 'used_bytes')$q$), '2000');
select pg_temp.is('media: the quota shows the plan limit',
  pg_temp.as_user(pg_temp.ctx('uD'), $q$select (public.site_media_quota() ->> 'limit_mb')$q$), '1024');
select pg_temp.fails('media: a receptionist cannot read the quota',
  pg_temp.as_user(pg_temp.ctx('uR'), $q$select public.site_media_quota()::text$q$), 'forbidden');
select pg_temp.fails('media: anonymous visitors cannot read the quota',
  pg_temp.as_anon($q$select public.site_media_quota()::text$q$), 'permission denied');
select pg_temp.is('media: an administrator deletes their own file',
  pg_temp.as_user(pg_temp.ctx('uD'), format($q$with d as (delete from storage.objects where name = %L returning 1) select count(*)::text from d$q$, pg_temp.ctx('objA'))), '1');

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
