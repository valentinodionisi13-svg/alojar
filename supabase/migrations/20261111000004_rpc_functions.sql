-- Public RPC surface for operations that need more than a single-row policy:
-- platform administration, invitations.
-- Every function re-checks authorization itself; none trusts its caller.

-- ------------------------------------------------------------- utilities

create or replace function private.new_token()
returns text language sql volatile set search_path = '' as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
$$;

create or replace function private.hash_token(token text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(token, 'UTF8')), 'hex')
$$;

create or replace function private.require_platform_owner(step_up boolean default false)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if step_up and not private.recent_mfa(interval '10 minutes') then
    raise exception 'mfa_reauthentication_required' using errcode = '42501';
  end if;
end $$;

-- System roles for a new organization. Owner holds every permission implicitly.
create or replace function private.seed_system_roles(org uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  admin_role uuid;
  receptionist_role uuid;
  staff_role uuid;
begin
  insert into public.roles (organization_id, key, name, is_system)
  values (org, 'owner', 'Owner', true);
  insert into public.roles (organization_id, key, name, is_system)
  values (org, 'admin', 'Administrator', true) returning id into admin_role;
  insert into public.roles (organization_id, key, name, is_system)
  values (org, 'receptionist', 'Receptionist', true) returning id into receptionist_role;
  insert into public.roles (organization_id, key, name, is_system)
  values (org, 'staff', 'Operations staff', true) returning id into staff_role;

  insert into public.role_permissions (organization_id, role_id, permission_key)
  select org, admin_role, p.key from public.permissions p
   where p.key <> 'payment_accounts.manage';

  insert into public.role_permissions (organization_id, role_id, permission_key)
  select org, receptionist_role, k
  from unnest(array['properties.view', 'bookings.view', 'bookings.create', 'bookings.update',
                    'bookings.cancel', 'guests.view', 'guests.manage', 'payments.record',
                    'checkin.manage']) k;

  insert into public.role_permissions (organization_id, role_id, permission_key)
  select org, staff_role, k
  from unnest(array['properties.view', 'bookings.view', 'checkin.manage']) k;
end $$;

-- ------------------------------------------------- platform administration

create or replace function public.platform_create_organization(
  p_name text, p_slug text, p_plan_code text,
  p_contact_name text default null, p_contact_email text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_plan uuid;
  v_org uuid;
begin
  perform private.require_platform_owner();
  select id into v_plan from public.plans where code = p_plan_code and is_active;
  if v_plan is null then
    raise exception 'unknown_plan' using errcode = 'P0001';
  end if;
  insert into public.organizations (name, slug, contact_name, contact_email)
  values (btrim(p_name), lower(btrim(p_slug)), nullif(btrim(p_contact_name), ''),
          nullif(lower(btrim(p_contact_email)), ''))
  returning id into v_org;
  insert into public.subscriptions (organization_id, plan_id, status, current_period_start)
  values (v_org, v_plan, 'active', current_date);
  perform private.seed_system_roles(v_org);
  return v_org;
end $$;

-- Critical: requires a recent MFA verification.
create or replace function public.platform_set_organization_status(p_organization_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_platform_owner(step_up => true);
  update public.organizations set status = p_status where id = p_organization_id;
  if not found then
    raise exception 'organization_not_found' using errcode = 'P0001';
  end if;
end $$;

-- Returns the raw invitation token once; only its hash is stored.
create or replace function public.platform_invite_organization_owner(p_organization_id uuid, p_email text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_role uuid;
  v_token text := private.new_token();
begin
  perform private.require_platform_owner();
  select id into v_role from public.roles
   where organization_id = p_organization_id and is_system and key = 'owner';
  if v_role is null then
    raise exception 'organization_not_found' using errcode = 'P0001';
  end if;
  insert into public.invitations (organization_id, email, role_id, all_properties, token_hash, expires_at, invited_by)
  values (p_organization_id, lower(btrim(p_email)), v_role, true,
          private.hash_token(v_token), now() + interval '7 days', (select auth.uid()));
  return v_token;
end $$;

-- Usage against plan limits: counters only, no tenant content.
create or replace function public.platform_organization_usage(p_organization_id uuid)
returns table (properties integer, users integer, pending_invitations integer,
               max_properties integer, max_users integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_platform_owner();
  return query
  select
    (select count(*)::integer from public.properties p
      where p.organization_id = p_organization_id and p.archived_at is null),
    (select count(*)::integer from public.memberships m
      where m.organization_id = p_organization_id and m.status = 'active'),
    (select count(*)::integer from public.invitations i
      where i.organization_id = p_organization_id and i.accepted_at is null and i.expires_at > now()),
    private.plan_limit(p_organization_id, 'max_properties'),
    private.plan_limit(p_organization_id, 'max_users');
end $$;

-- ------------------------------------------------------------ invitations

create or replace function public.create_invitation(
  p_email text, p_role_id uuid, p_all_properties boolean default false,
  p_property_ids uuid[] default '{}')
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := private.current_org_id();
  v_token text := private.new_token();
  v_limit integer;
  v_used integer;
  v_property_ids uuid[] := coalesce(p_property_ids, '{}');
begin
  if v_org is null
     or not private.has_permission('users.manage')
     or not private.org_is_writable() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not private.role_assignable(p_role_id) then
    raise exception 'role_not_assignable' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(v_property_ids) pid
             where not private.can_access_property(pid)) then
    raise exception 'property_not_accessible' using errcode = '42501';
  end if;

  perform 1 from public.organizations o where o.id = v_org for update;
  v_limit := private.plan_limit(v_org, 'max_users');
  if v_limit is not null then
    select (select count(*) from public.memberships m
             where m.organization_id = v_org and m.status = 'active')
         + (select count(*) from public.invitations i
             where i.organization_id = v_org and i.accepted_at is null and i.expires_at > now())
      into v_used;
    if v_used >= v_limit then
      raise exception 'plan_limit_reached:max_users' using errcode = 'P0001';
    end if;
  end if;

  delete from public.invitations
   where organization_id = v_org and email = lower(btrim(p_email))
     and accepted_at is null and expires_at <= now();

  insert into public.invitations (organization_id, email, role_id, all_properties, property_ids,
                                  token_hash, expires_at, invited_by)
  values (v_org, lower(btrim(p_email)), p_role_id, coalesce(p_all_properties, false),
          case when coalesce(p_all_properties, false) then '{}' else v_property_ids end,
          private.hash_token(v_token), now() + interval '7 days', (select auth.uid()));
  return v_token;
end $$;

-- The signed-in user's verified email must match the invitation.
create or replace function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := (select auth.uid());
  v_email text;
  v_inv public.invitations%rowtype;
  v_membership uuid;
begin
  if v_user is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Only a confirmed email address counts as identity.
  select lower(u.email) into v_email from auth.users u
   where u.id = v_user and u.email_confirmed_at is not null;
  select * into v_inv from public.invitations
   where token_hash = private.hash_token(p_token)
   for update;
  if not found or v_inv.accepted_at is not null or v_inv.expires_at <= now()
     or v_email is null or v_inv.email <> v_email then
    raise exception 'invalid_invitation' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.organizations o
                 where o.id = v_inv.organization_id and o.status = 'active') then
    raise exception 'invalid_invitation' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.memberships m where m.user_id = v_user) then
    raise exception 'user_already_belongs_to_an_organization' using errcode = 'P0001';
  end if;

  insert into public.memberships (organization_id, user_id, role_id, all_properties)
  values (v_inv.organization_id, v_user, v_inv.role_id, v_inv.all_properties)
  returning id into v_membership;

  insert into public.property_access (organization_id, membership_id, property_id)
  select v_inv.organization_id, v_membership, p.id
  from public.properties p
  where p.organization_id = v_inv.organization_id and p.id = any (v_inv.property_ids);

  update public.invitations set accepted_at = now() where id = v_inv.id;
  return v_inv.organization_id;
end $$;

-- The caller's effective permission keys, for the server-side auth context.
create or replace function public.my_permissions()
returns setof text language sql stable security definer set search_path = '' as $$
  select p.key from public.permissions p where private.has_permission(p.key)
$$;

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

revoke all on function public.platform_create_organization(text, text, text, text, text) from public, anon;
revoke all on function public.platform_set_organization_status(uuid, text) from public, anon;
revoke all on function public.platform_invite_organization_owner(uuid, text) from public, anon;
revoke all on function public.platform_organization_usage(uuid) from public, anon;
revoke all on function public.create_invitation(text, uuid, boolean, uuid[]) from public, anon;
revoke all on function public.accept_invitation(text) from public, anon;
revoke all on function public.my_permissions() from public, anon;

grant execute on function public.platform_create_organization(text, text, text, text, text) to authenticated;
grant execute on function public.platform_set_organization_status(uuid, text) to authenticated;
grant execute on function public.platform_invite_organization_owner(uuid, text) to authenticated;
grant execute on function public.platform_organization_usage(uuid) to authenticated;
grant execute on function public.create_invitation(text, uuid, boolean, uuid[]) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;
grant execute on function public.my_permissions() to authenticated;
