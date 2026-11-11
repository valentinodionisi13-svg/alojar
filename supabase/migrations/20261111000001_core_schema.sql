-- Phase 1 core schema: platform, organizations, access control, properties, audit.
-- Tables only. Functions, triggers, RLS and grants live in the following migrations.

create schema if not exists private;

-- ---------------------------------------------------------------- platform

create table public.plans (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[a-z][a-z0-9_]*$'),
  name        text not null check (length(btrim(name)) between 1 and 80),
  description text,
  price_minor bigint not null default 0 check (price_minor >= 0),
  currency    char(3) not null default 'ARS' check (currency ~ '^[A-Z]{3}$'),
  is_public   boolean not null default true,
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Limits and feature flags are data, never code. A missing key means "unlimited"
-- for numeric limits and "disabled" for boolean features.
create table public.plan_features (
  plan_id uuid  not null references public.plans(id) on delete cascade,
  key     text  not null check (key ~ '^[a-z][a-z0-9_.]*$'),
  value   jsonb not null,
  primary key (plan_id, key)
);

-- Exactly one platform owner. The boolean primary key makes a second row impossible.
create table public.platform_owner (
  singleton  boolean primary key default true check (singleton),
  user_id    uuid not null unique references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------- organizations

create table public.organizations (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(btrim(name)) between 1 and 120),
  slug           text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  status         text not null default 'active'
                   check (status in ('active', 'suspended', 'deactivated')),
  contact_name   text,
  contact_email  text,
  default_locale text not null default 'es',
  currency       char(3) not null default 'ARS' check (currency ~ '^[A-Z]{3}$'),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- SaaS billing. Never related to guest payments (separate module, later phase).
create table public.subscriptions (
  id                   uuid primary key default gen_random_uuid(),
  organization_id      uuid not null unique references public.organizations(id) on delete cascade,
  plan_id              uuid not null references public.plans(id),
  status               text not null default 'active'
                         check (status in ('trialing', 'active', 'past_due', 'grace', 'suspended', 'cancelled')),
  current_period_start date,
  current_period_end   date,
  grace_until          date,
  notes                text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check (current_period_start is null or current_period_end is null
         or current_period_end >= current_period_start)
);
create index subscriptions_plan_id_idx on public.subscriptions (plan_id);

create table public.subscription_payments (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  amount_minor    bigint not null check (amount_minor > 0),
  currency        char(3) not null default 'ARS' check (currency ~ '^[A-Z]{3}$'),
  paid_at         date not null,
  method          text not null check (method in ('transfer', 'cash', 'mercadopago', 'other')),
  reference       text,
  notes           text,
  recorded_by     uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now()
);
create index subscription_payments_org_idx on public.subscription_payments (organization_id);
create index subscription_payments_subscription_idx on public.subscription_payments (subscription_id);
create index subscription_payments_recorded_by_idx on public.subscription_payments (recorded_by);

-- ------------------------------------------------------------------ access

create table public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  full_name  text check (full_name is null or length(full_name) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Global, fixed catalog. Seeded by migration and mirrored in src/modules/access.
create table public.permissions (
  key         text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  description text not null
);

create table public.roles (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  key             text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name            text not null check (length(btrim(name)) between 1 and 80),
  is_system       boolean not null default false,
  created_at      timestamptz not null default now(),
  unique (organization_id, key),
  unique (organization_id, id)
);

create table public.role_permissions (
  organization_id uuid not null,
  role_id         uuid not null,
  permission_key  text not null references public.permissions(key) on delete cascade,
  primary key (role_id, permission_key),
  foreign key (organization_id, role_id)
    references public.roles (organization_id, id) on delete cascade
);
create index role_permissions_org_role_idx on public.role_permissions (organization_id, role_id);
create index role_permissions_permission_idx on public.role_permissions (permission_key);

-- A panel user belongs to exactly one organization: user_id is unique.
create table public.memberships (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id         uuid not null unique references auth.users(id) on delete cascade,
  role_id         uuid not null,
  all_properties  boolean not null default false,
  status          text not null default 'active' check (status in ('active', 'disabled')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, id),
  foreign key (organization_id, role_id)
    references public.roles (organization_id, id) on delete restrict
);
create index memberships_org_idx on public.memberships (organization_id);
create index memberships_org_role_idx on public.memberships (organization_id, role_id);

-- Per-user overrides on top of the role.
create table public.membership_permissions (
  organization_id uuid not null,
  membership_id   uuid not null,
  permission_key  text not null references public.permissions(key) on delete cascade,
  effect          text not null check (effect in ('grant', 'deny')),
  primary key (membership_id, permission_key),
  foreign key (organization_id, membership_id)
    references public.memberships (organization_id, id) on delete cascade
);
create index membership_permissions_org_membership_idx
  on public.membership_permissions (organization_id, membership_id);
create index membership_permissions_permission_idx on public.membership_permissions (permission_key);

-- -------------------------------------------------------------- properties

create table public.properties (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name            text not null check (length(btrim(name)) between 1 and 120),
  slug            text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$'),
  status          text not null default 'active' check (status in ('active', 'inactive')),
  default_locale  text not null default 'es',
  currency        char(3) not null default 'ARS' check (currency ~ '^[A-Z]{3}$'),
  timezone        text not null default 'America/Argentina/Buenos_Aires',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  archived_at     timestamptz,
  unique (organization_id, slug),
  unique (organization_id, id)
);

create table public.property_access (
  organization_id uuid not null,
  membership_id   uuid not null,
  property_id     uuid not null,
  created_at      timestamptz not null default now(),
  primary key (membership_id, property_id),
  foreign key (organization_id, membership_id)
    references public.memberships (organization_id, id) on delete cascade,
  foreign key (organization_id, property_id)
    references public.properties (organization_id, id) on delete cascade
);
create index property_access_org_membership_idx on public.property_access (organization_id, membership_id);
create index property_access_org_property_idx on public.property_access (organization_id, property_id);

-- ------------------------------------------------------------- invitations

-- Only the SHA-256 hash of the token is stored. The raw token is returned once.
create table public.invitations (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email           text not null check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role_id         uuid not null,
  all_properties  boolean not null default false,
  property_ids    uuid[] not null default '{}',
  token_hash      text not null unique,
  expires_at      timestamptz not null,
  accepted_at     timestamptz,
  invited_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  foreign key (organization_id, role_id)
    references public.roles (organization_id, id) on delete cascade
);
create index invitations_org_idx on public.invitations (organization_id);
create index invitations_org_role_idx on public.invitations (organization_id, role_id);
create index invitations_invited_by_idx on public.invitations (invited_by);
create unique index invitations_pending_email_idx
  on public.invitations (organization_id, email) where accepted_at is null;

-- ------------------------------------------------------------------- audit

-- Append-only. Rows are written by triggers and SECURITY DEFINER functions only.
create table public.audit_log (
  id              bigint generated always as identity primary key,
  occurred_at     timestamptz not null default now(),
  actor_user_id   uuid,
  actor_type      text not null check (actor_type in ('platform_owner', 'member', 'system')),
  organization_id uuid,
  action          text not null,
  entity_type     text not null,
  entity_id       text,
  metadata        jsonb not null default '{}'::jsonb
);
create index audit_log_org_time_idx on public.audit_log (organization_id, occurred_at desc);
create index audit_log_time_idx on public.audit_log (occurred_at desc);
