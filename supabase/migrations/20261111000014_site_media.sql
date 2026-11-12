-- Phase 5 (ADR 0021): logo and photos of public sites live in one public Storage bucket.
-- Paths are <organization_id>/<site_id>/<file>. Only the organization's own site editors can write.
-- Guarded so a plain PostgreSQL (database tests without Storage) still applies every migration.

create or replace function private.site_media_org(object_name text)
returns uuid language sql immutable set search_path = '' as $$
  select case when split_part(object_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then split_part(object_name, '/', 1)::uuid end
$$;

do $$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'storage schema not present: skipping bucket and policies';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('site-media', 'site-media', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do update
    set public = true, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

  drop policy if exists site_media_select on storage.objects;
  drop policy if exists site_media_insert on storage.objects;
  drop policy if exists site_media_update on storage.objects;
  drop policy if exists site_media_delete on storage.objects;

  create policy site_media_select on storage.objects for select to authenticated
    using (bucket_id = 'site-media' and private.site_media_org(name) = (select private.current_org_id()));
  create policy site_media_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'site-media' and private.site_media_org(name) = (select private.current_org_id())
                and (select private.has_permission('site.manage')) and (select private.org_is_writable()));
  create policy site_media_update on storage.objects for update to authenticated
    using (bucket_id = 'site-media' and private.site_media_org(name) = (select private.current_org_id())
           and (select private.has_permission('site.manage')))
    with check (bucket_id = 'site-media' and private.site_media_org(name) = (select private.current_org_id()));
  create policy site_media_delete on storage.objects for delete to authenticated
    using (bucket_id = 'site-media' and private.site_media_org(name) = (select private.current_org_id())
           and (select private.has_permission('site.manage')));
end $$;

-- How much space the signed-in organization uses and what its plan allows (null = no limit).
create or replace function public.site_media_quota()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  org uuid := private.current_org_id();
  used bigint := 0;
begin
  if org is null or not private.has_permission('site.manage') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if to_regclass('storage.objects') is not null then
    execute $q$select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects
               where bucket_id = 'site-media' and private.site_media_org(name) = $1$q$ into used using org;
  end if;
  return jsonb_build_object('used_bytes', used, 'limit_mb', private.plan_limit(org, 'storage_mb'));
end $$;

revoke all on function public.site_media_quota() from public, anon;
grant execute on function public.site_media_quota() to authenticated;
