-- Row Level Security and privileges.
-- Rule: every table has RLS enabled. anon has no access to anything in Phase 1.
-- Column-level grants keep protected columns (status, ids, flags) out of reach
-- even when a row-level policy allows the update.

alter table public.plans                  enable row level security;
alter table public.plan_features          enable row level security;
alter table public.platform_owner         enable row level security;
alter table public.organizations          enable row level security;
alter table public.subscriptions          enable row level security;
alter table public.subscription_payments  enable row level security;
alter table public.profiles               enable row level security;
alter table public.permissions            enable row level security;
alter table public.roles                  enable row level security;
alter table public.role_permissions       enable row level security;
alter table public.memberships            enable row level security;
alter table public.membership_permissions enable row level security;
alter table public.properties             enable row level security;
alter table public.property_access        enable row level security;
alter table public.invitations            enable row level security;
alter table public.audit_log              enable row level security;

revoke all on all tables in schema public from anon, authenticated;
grant all on all tables in schema public to service_role;

-- ------------------------------------------------------------------ plans

grant select, insert, update, delete on public.plans to authenticated;
grant select, insert, update, delete on public.plan_features to authenticated;

create policy plans_select on public.plans for select to authenticated
  using ((is_active and is_public)
         or id = (select private.current_plan_id())
         or (select private.is_platform_owner()));
create policy plans_insert on public.plans for insert to authenticated
  with check ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));
create policy plans_update on public.plans for update to authenticated
  using ((select private.is_platform_owner()))
  with check ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));
create policy plans_delete on public.plans for delete to authenticated
  using ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));

create policy plan_features_select on public.plan_features for select to authenticated
  using (plan_id = (select private.current_plan_id())
         or (select private.is_platform_owner())
         or exists (select 1 from public.plans p
                    where p.id = plan_id and p.is_active and p.is_public));
create policy plan_features_insert on public.plan_features for insert to authenticated
  with check ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));
create policy plan_features_update on public.plan_features for update to authenticated
  using ((select private.is_platform_owner()))
  with check ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));
create policy plan_features_delete on public.plan_features for delete to authenticated
  using ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));

-- --------------------------------------------------------- platform owner

-- Read-only for the owner itself. Written once by the bootstrap script.
grant select on public.platform_owner to authenticated;
create policy platform_owner_select on public.platform_owner for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------- organizations

-- Created and status-managed only through platform_* functions.
grant select on public.organizations to authenticated;
grant update (name, contact_name, contact_email, default_locale) on public.organizations to authenticated;

create policy organizations_select on public.organizations for select to authenticated
  using (id = (select private.current_org_id()) or (select private.is_platform_owner()));
create policy organizations_update on public.organizations for update to authenticated
  using (id = (select private.current_org_id())
         and (select private.has_permission('organization.manage'))
         and (select private.org_is_writable()))
  with check (id = (select private.current_org_id()));

-- ---------------------------------------------------------- subscriptions

grant select, update (plan_id, status, current_period_start, current_period_end, grace_until, notes)
  on public.subscriptions to authenticated;
grant select, insert on public.subscription_payments to authenticated;

create policy subscriptions_select on public.subscriptions for select to authenticated
  using ((select private.is_platform_owner())
         or (organization_id = (select private.current_org_id())
             and (select private.has_permission('billing.view'))));
create policy subscriptions_update on public.subscriptions for update to authenticated
  using ((select private.is_platform_owner()))
  with check ((select private.is_platform_owner()) and (select private.recent_mfa(interval '10 minutes')));

create policy subscription_payments_select on public.subscription_payments for select to authenticated
  using ((select private.is_platform_owner())
         or (organization_id = (select private.current_org_id())
             and (select private.has_permission('billing.view'))));
create policy subscription_payments_insert on public.subscription_payments for insert to authenticated
  with check ((select private.is_platform_owner()) and recorded_by = (select auth.uid()));

-- --------------------------------------------------------------- profiles

grant select, insert (user_id, full_name), update (full_name) on public.profiles to authenticated;

create policy profiles_select on public.profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select private.shares_org_with(user_id)));
create policy profiles_insert on public.profiles for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ------------------------------------------------------ roles/permissions

grant select on public.permissions to authenticated;
create policy permissions_select on public.permissions for select to authenticated using (true);

grant select, insert (organization_id, key, name), update (name), delete on public.roles to authenticated;

create policy roles_select on public.roles for select to authenticated
  using (organization_id = (select private.current_org_id()));
create policy roles_insert on public.roles for insert to authenticated
  with check (organization_id = (select private.current_org_id())
              and not is_system
              and (select private.has_permission('roles.manage'))
              and (select private.org_is_writable()));
create policy roles_update on public.roles for update to authenticated
  using (organization_id = (select private.current_org_id())
         and not is_system
         and (select private.has_permission('roles.manage'))
         and (select private.org_is_writable()))
  with check (organization_id = (select private.current_org_id()) and not is_system);
create policy roles_delete on public.roles for delete to authenticated
  using (organization_id = (select private.current_org_id())
         and not is_system
         and (select private.has_permission('roles.manage'))
         and (select private.org_is_writable()));

grant select, insert, delete on public.role_permissions to authenticated;

create policy role_permissions_select on public.role_permissions for select to authenticated
  using (organization_id = (select private.current_org_id()));
-- You can only put into a role a permission you hold yourself.
create policy role_permissions_insert on public.role_permissions for insert to authenticated
  with check (organization_id = (select private.current_org_id())
              and (select private.has_permission('roles.manage'))
              and (select private.org_is_writable())
              and private.has_permission(permission_key)
              and exists (select 1 from public.roles r where r.id = role_id and not r.is_system));
create policy role_permissions_delete on public.role_permissions for delete to authenticated
  using (organization_id = (select private.current_org_id())
         and (select private.has_permission('roles.manage'))
         and (select private.org_is_writable())
         and exists (select 1 from public.roles r where r.id = role_id and not r.is_system));

-- ------------------------------------------------------------ memberships

-- Created only by accept_invitation(). Nobody edits their own membership.
grant select, update (role_id, all_properties, status), delete on public.memberships to authenticated;

create policy memberships_select on public.memberships for select to authenticated
  using (organization_id = (select private.current_org_id()));
create policy memberships_update on public.memberships for update to authenticated
  using (organization_id = (select private.current_org_id())
         and user_id <> (select auth.uid())
         and (select private.has_permission('users.manage'))
         and (select private.org_is_writable())
         and private.role_assignable(role_id))
  with check (organization_id = (select private.current_org_id())
              and private.role_assignable(role_id));
create policy memberships_delete on public.memberships for delete to authenticated
  using (organization_id = (select private.current_org_id())
         and user_id <> (select auth.uid())
         and (select private.has_permission('users.manage'))
         and (select private.org_is_writable())
         and private.role_assignable(role_id));

grant select, insert, delete on public.membership_permissions to authenticated;

create policy membership_permissions_select on public.membership_permissions for select to authenticated
  using (organization_id = (select private.current_org_id()));
create policy membership_permissions_insert on public.membership_permissions for insert to authenticated
  with check (organization_id = (select private.current_org_id())
              and (select private.has_permission('users.manage'))
              and (select private.org_is_writable())
              and private.membership_manageable(membership_id)
              and (effect = 'deny' or private.has_permission(permission_key)));
create policy membership_permissions_delete on public.membership_permissions for delete to authenticated
  using (organization_id = (select private.current_org_id())
         and (select private.has_permission('users.manage'))
         and (select private.org_is_writable())
         and private.membership_manageable(membership_id)
         and (effect = 'grant' or private.has_permission(permission_key)));

-- ------------------------------------------------------------- properties

-- No delete: properties are archived.
grant select,
      insert (organization_id, name, slug, status, default_locale, currency, timezone),
      update (name, slug, status, default_locale, currency, timezone, archived_at)
  on public.properties to authenticated;

create policy properties_select on public.properties for select to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(id));
create policy properties_insert on public.properties for insert to authenticated
  with check (organization_id = (select private.current_org_id())
              and (select private.has_permission('properties.manage'))
              and (select private.org_is_writable()));
create policy properties_update on public.properties for update to authenticated
  using (organization_id = (select private.current_org_id())
         and private.property_in_scope(id)
         and (select private.has_permission('properties.manage'))
         and (select private.org_is_writable()))
  with check (organization_id = (select private.current_org_id()));

grant select, insert (organization_id, membership_id, property_id), delete
  on public.property_access to authenticated;

create policy property_access_select on public.property_access for select to authenticated
  using (organization_id = (select private.current_org_id()));
create policy property_access_insert on public.property_access for insert to authenticated
  with check (organization_id = (select private.current_org_id())
              and (select private.has_permission('users.manage'))
              and (select private.org_is_writable())
              and private.membership_manageable(membership_id)
              and private.can_access_property(property_id));
create policy property_access_delete on public.property_access for delete to authenticated
  using (organization_id = (select private.current_org_id())
         and (select private.has_permission('users.manage'))
         and (select private.org_is_writable())
         and private.membership_manageable(membership_id));

-- ------------------------------------------------------------ invitations

-- Created by create_invitation() / platform_invite_organization_owner().
grant select (id, organization_id, email, role_id, all_properties, property_ids,
              expires_at, accepted_at, invited_by, created_at),
      delete
  on public.invitations to authenticated;

create policy invitations_select on public.invitations for select to authenticated
  using (organization_id = (select private.current_org_id())
         and (select private.has_permission('users.manage')));
create policy invitations_delete on public.invitations for delete to authenticated
  using (organization_id = (select private.current_org_id())
         and accepted_at is null
         and (select private.has_permission('users.manage'))
         and (select private.org_is_writable())
         and private.role_assignable(role_id));

-- ------------------------------------------------------------------ audit

grant select on public.audit_log to authenticated;
create policy audit_log_select on public.audit_log for select to authenticated
  using ((select private.is_platform_owner())
         or (organization_id = (select private.current_org_id())
             and (select private.has_permission('audit.view'))));
