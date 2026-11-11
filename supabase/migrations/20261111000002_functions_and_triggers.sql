-- Authorization helpers, integrity triggers, plan limits and audit.
-- Helpers live in the non-exposed "private" schema and are SECURITY DEFINER so
-- that RLS policies can call them without recursive policy evaluation.

revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ------------------------------------------------------ identity helpers

create or replace function private.current_org_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select m.organization_id
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and o.status <> 'deactivated'
$$;

create or replace function private.current_membership_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select m.id
  from public.memberships m
  join public.organizations o on o.id = m.organization_id
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and o.status <> 'deactivated'
$$;

create or replace function private.current_plan_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.plan_id from public.subscriptions s
  where s.organization_id = private.current_org_id()
$$;

-- Suspended organizations keep read access and lose every write.
create or replace function private.org_is_writable()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = (select auth.uid())
      and m.status = 'active'
      and o.status = 'active'
  )
$$;

-- The platform owner is identified by user id (never by email) and must hold
-- an MFA-verified session (aal2).
create or replace function private.is_platform_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
           select 1 from public.platform_owner po where po.user_id = (select auth.uid())
         )
     and coalesce((select auth.jwt()) ->> 'aal', '') = 'aal2'
$$;

-- Step-up check for critical platform operations.
create or replace function private.recent_mfa(max_age interval)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from jsonb_array_elements(coalesce((select auth.jwt()) -> 'amr', '[]'::jsonb)) e
    where e ->> 'method' = 'totp'
      and (e ->> 'timestamp') ~ '^[0-9]+$'
      and to_timestamp((e ->> 'timestamp')::bigint) > now() - max_age
  )
$$;

create or replace function private.is_org_owner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    join public.roles r on r.id = m.role_id
    where m.user_id = (select auth.uid())
      and m.status = 'active'
      and o.status <> 'deactivated'
      and r.is_system and r.key = 'owner'
  )
$$;

-- Resolution order: owner role -> explicit deny -> explicit grant -> role.
create or replace function private.has_permission(p text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
             when r.is_system and r.key = 'owner' then true
             when mp.effect = 'deny' then false
             when mp.effect = 'grant' then true
             else exists (
               select 1 from public.role_permissions rp
               where rp.role_id = m.role_id and rp.permission_key = p
             )
           end
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    join public.roles r on r.id = m.role_id
    left join public.membership_permissions mp
           on mp.membership_id = m.id and mp.permission_key = p
    where m.user_id = (select auth.uid())
      and m.status = 'active'
      and o.status <> 'deactivated'
  ), false)
$$;

create or replace function private.can_access_property(pid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    join public.properties p on p.id = pid and p.organization_id = m.organization_id
    where m.user_id = (select auth.uid())
      and m.status = 'active'
      and o.status <> 'deactivated'
      and (m.all_properties
           or exists (select 1 from public.property_access pa
                      where pa.membership_id = m.id and pa.property_id = pid))
  )
$$;

-- Same check without reading public.properties. Used by the policies ON properties:
-- a policy that reads its own table cannot see the row being inserted. The caller
-- must also compare organization_id, which those policies do.
create or replace function private.property_in_scope(pid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.memberships m
    join public.organizations o on o.id = m.organization_id
    where m.user_id = (select auth.uid())
      and m.status = 'active'
      and o.status <> 'deactivated'
      and (m.all_properties
           or exists (select 1 from public.property_access pa
                      where pa.membership_id = m.id and pa.property_id = pid))
  )
$$;

-- A user may only hand out a role whose permissions they hold themselves.
-- Only an owner may assign or touch the owner role.
create or replace function private.role_assignable(rid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when not exists (select 1 from public.roles r
                     where r.id = rid and r.organization_id = private.current_org_id()) then false
    when private.is_org_owner() then true
    else not exists (select 1 from public.roles r
                     where r.id = rid and r.is_system and r.key = 'owner')
         and not exists (select 1 from public.role_permissions rp
                         where rp.role_id = rid
                           and not private.has_permission(rp.permission_key))
  end
$$;

-- True when the membership belongs to another user of the caller's organization
-- and the caller could assign that member's current role.
create or replace function private.membership_manageable(mid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.id = mid
      and m.organization_id = private.current_org_id()
      and m.user_id <> (select auth.uid())
      and private.role_assignable(m.role_id)
  )
$$;

create or replace function private.shares_org_with(uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.user_id = uid and m.organization_id = private.current_org_id()
  )
$$;

-- ------------------------------------------------------------ plan limits

-- Returns null when the plan sets no limit for the key (unlimited).
create or replace function private.plan_limit(org uuid, feature_key text)
returns integer language sql stable security definer set search_path = '' as $$
  select case when jsonb_typeof(pf.value) = 'number' then (pf.value #>> '{}')::integer end
  from public.subscriptions s
  join public.plan_features pf on pf.plan_id = s.plan_id and pf.key = feature_key
  where s.organization_id = org
$$;

create or replace function private.enforce_property_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  max_allowed integer;
  current_count integer;
begin
  if tg_op = 'UPDATE' and not (old.archived_at is not null and new.archived_at is null) then
    return new;
  end if;
  -- Serialize per organization so concurrent inserts cannot exceed the limit.
  perform 1 from public.organizations o where o.id = new.organization_id for update;
  max_allowed := private.plan_limit(new.organization_id, 'max_properties');
  if max_allowed is null then return new; end if;
  select count(*) into current_count from public.properties p
   where p.organization_id = new.organization_id and p.archived_at is null and p.id <> new.id;
  if current_count >= max_allowed then
    raise exception 'plan_limit_reached:max_properties' using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function private.enforce_user_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  max_allowed integer;
  current_count integer;
begin
  if tg_op = 'UPDATE' and not (old.status <> 'active' and new.status = 'active') then
    return new;
  end if;
  if new.status <> 'active' then return new; end if;
  perform 1 from public.organizations o where o.id = new.organization_id for update;
  max_allowed := private.plan_limit(new.organization_id, 'max_users');
  if max_allowed is null then return new; end if;
  select count(*) into current_count from public.memberships m
   where m.organization_id = new.organization_id and m.status = 'active' and m.id <> new.id;
  if current_count >= max_allowed then
    raise exception 'plan_limit_reached:max_users' using errcode = 'P0001';
  end if;
  return new;
end $$;

-- ----------------------------------------------------- integrity triggers

create or replace function private.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Strict separation between the platform owner and organization roles.
create or replace function private.guard_membership()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.platform_owner po where po.user_id = new.user_id) then
    raise exception 'platform_owner_cannot_hold_membership' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE'
     and (new.user_id <> old.user_id or new.organization_id <> old.organization_id) then
    raise exception 'membership_identity_is_immutable' using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function private.guard_platform_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from public.memberships m where m.user_id = new.user_id) then
      raise exception 'organization_member_cannot_be_platform_owner' using errcode = 'P0001';
    end if;
    return new;
  end if;
  -- Changing or removing the owner is a deliberate, direct database operation.
  if session_user not in ('postgres', 'supabase_admin') then
    raise exception 'platform_owner_is_immutable' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

-- An organization can never be left without an active owner.
create or replace function private.guard_last_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  owner_role uuid;
begin
  -- Organization being removed (cascade): nothing to protect.
  if not exists (select 1 from public.organizations o where o.id = old.organization_id) then
    return coalesce(new, old);
  end if;
  select r.id into owner_role from public.roles r
   where r.organization_id = old.organization_id and r.is_system and r.key = 'owner';
  if old.role_id is distinct from owner_role or old.status <> 'active' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.role_id = old.role_id and new.status = 'active' then
    return new;
  end if;
  perform 1 from public.organizations o where o.id = old.organization_id for update;
  if not exists (
    select 1 from public.memberships m
    where m.organization_id = old.organization_id
      and m.role_id = owner_role and m.status = 'active' and m.id <> old.id
  ) then
    raise exception 'last_owner_cannot_be_removed' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end $$;

-- System roles are fixed: key, flag and organization never change, and they
-- cannot be deleted while the organization exists.
create or replace function private.guard_system_role()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.is_system and exists (select 1 from public.organizations o where o.id = old.organization_id) then
      raise exception 'system_role_is_immutable' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if new.key <> old.key or new.is_system <> old.is_system
     or new.organization_id <> old.organization_id then
    raise exception 'role_identity_is_immutable' using errcode = 'P0001';
  end if;
  return new;
end $$;

create or replace function private.guard_audit_log()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'audit_log_is_append_only' using errcode = 'P0001';
end $$;

-- ------------------------------------------------------------------ audit

-- Never store personal data or secrets in audit metadata.
create or replace function private.audit_row_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  ref jsonb := coalesce(row_new, row_old);
  redacted constant text[] := array['contact_name', 'contact_email', 'email', 'full_name',
                                    'token_hash', 'notes', 'reference'];
  actor uuid := (select auth.uid());
  org uuid;
begin
  org := case when tg_table_name = 'organizations' then (ref ->> 'id')::uuid
              else nullif(ref ->> 'organization_id', '')::uuid end;
  insert into public.audit_log (actor_user_id, actor_type, organization_id, action, entity_type, entity_id, metadata)
  values (
    actor,
    case when actor is null then 'system'
         when exists (select 1 from public.platform_owner po where po.user_id = actor) then 'platform_owner'
         else 'member' end,
    org,
    lower(tg_op),
    tg_table_name,
    coalesce(ref ->> 'id', ref ->> 'membership_id', ref ->> 'role_id', ref ->> 'plan_id', ref ->> 'user_id'),
    jsonb_strip_nulls(jsonb_build_object(
      'new', row_new - redacted,
      'old', row_old - redacted
    ))
  );
  return coalesce(new, old);
end $$;

-- ---------------------------------------------------------------- triggers

create trigger plans_set_updated_at before update on public.plans
  for each row execute function private.set_updated_at();
create trigger organizations_set_updated_at before update on public.organizations
  for each row execute function private.set_updated_at();
create trigger subscriptions_set_updated_at before update on public.subscriptions
  for each row execute function private.set_updated_at();
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger memberships_set_updated_at before update on public.memberships
  for each row execute function private.set_updated_at();
create trigger properties_set_updated_at before update on public.properties
  for each row execute function private.set_updated_at();

create trigger memberships_guard before insert or update on public.memberships
  for each row execute function private.guard_membership();
create trigger memberships_guard_last_owner before update or delete on public.memberships
  for each row execute function private.guard_last_owner();
create trigger memberships_enforce_user_limit before insert or update on public.memberships
  for each row execute function private.enforce_user_limit();
create trigger properties_enforce_limit before insert or update on public.properties
  for each row execute function private.enforce_property_limit();
create trigger platform_owner_guard before insert or update or delete on public.platform_owner
  for each row execute function private.guard_platform_owner();
create trigger roles_guard_system before update or delete on public.roles
  for each row execute function private.guard_system_role();
create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function private.guard_audit_log();

create trigger audit_plans after insert or update or delete on public.plans
  for each row execute function private.audit_row_change();
create trigger audit_plan_features after insert or update or delete on public.plan_features
  for each row execute function private.audit_row_change();
create trigger audit_platform_owner after insert or update or delete on public.platform_owner
  for each row execute function private.audit_row_change();
create trigger audit_organizations after insert or update or delete on public.organizations
  for each row execute function private.audit_row_change();
create trigger audit_subscriptions after insert or update or delete on public.subscriptions
  for each row execute function private.audit_row_change();
create trigger audit_subscription_payments after insert on public.subscription_payments
  for each row execute function private.audit_row_change();
create trigger audit_roles after insert or update or delete on public.roles
  for each row execute function private.audit_row_change();
create trigger audit_role_permissions after insert or delete on public.role_permissions
  for each row execute function private.audit_row_change();
create trigger audit_memberships after insert or update or delete on public.memberships
  for each row execute function private.audit_row_change();
create trigger audit_membership_permissions after insert or update or delete on public.membership_permissions
  for each row execute function private.audit_row_change();
create trigger audit_property_access after insert or delete on public.property_access
  for each row execute function private.audit_row_change();
create trigger audit_properties after insert or update or delete on public.properties
  for each row execute function private.audit_row_change();
create trigger audit_invitations after insert or update or delete on public.invitations
  for each row execute function private.audit_row_change();

-- Helper functions are callable by signed-in users only (policies need them).
revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
