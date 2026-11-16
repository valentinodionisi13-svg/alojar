# Database

Migrations: `supabase/migrations/` (versioned, never edited once applied).
Tests: `supabase/tests/` (`npm run test:db`).

## Conventions

- `uuid` primary keys; `created_at` / `updated_at`.
- Every business table: `organization_id` + RLS + leak test.
- Composite foreign keys `(organization_id, id)` between business tables.
- Money: `*_minor bigint` + `currency char(3)`.
- States as `text` with `CHECK`.
- Helper functions live in schema `private` (not exposed by the API), `SECURITY DEFINER`, `search_path = ''`.
- `anon` has no table privileges. `authenticated` gets column-level grants: protected columns
  (status, ids, flags, token hashes) are unreachable even when a row policy allows the write.

## Phase 1 tables

| Domain | Tables |
| --- | --- |
| Platform | `plans`, `plan_features`, `platform_owner`, `platform_organization_notes` (owner-only private notes, ADR 0022) |
| Organizations and billing | `organizations`, `subscriptions`, `subscription_payments` |
| Access | `profiles` (with a copy of the account email, written only by a trigger on `auth.users`), `permissions`, `roles`, `role_permissions`, `memberships`, `membership_permissions`, `invitations` |
| Properties | `properties`, `property_access` |
| Accommodations (Phase 2) | `unit_types`, `units` (slots for pooled types), `rates` (base + seasons), `unit_occupancy` (blocks now; bookings and holds in Phase 3) |
| Bookings (Phase 3) | `guests` (no link to panel users), `bookings`, `booking_nights` (price of each night); `unit_occupancy` rows of kind `booking` |
| Payments (Phase 4) | `payments` (immutable entries and reversals; `properties.deposit_percent`; `provider_payment_id`), `payment_accounts` (encrypted tokens, no select grant on token columns), `payment_links`, `webhook_events` (service role only) |
| Audit | `audit_log` (append-only) |

## Authorization helpers (`private`)

| Function | Meaning |
| --- | --- |
| `current_org_id()` | Organization of the caller's active membership (null if deactivated) |
| `has_permission(key)` | Owner role, then explicit deny, then explicit grant, then role |
| `can_access_property(id)` / `property_in_scope(id)` | `all_properties` or a `property_access` row |
| `org_is_writable()` | Organization status is `active` (suspended = read-only) |
| `role_assignable(role)` / `membership_manageable(m)` | Anti-escalation: you only hand out what you hold; only owners touch owners |
| `is_platform_owner()` | Caller is the single owner AND the session is aal2 |
| `recent_mfa(interval)` | Step-up for critical platform operations |
| `plan_limit(org, key)` | Numeric plan limit, null = unlimited |

## RPC (`public`)

`platform_create_organization`, `platform_set_organization_status`, `platform_invite_organization_owner`,
`platform_organization_usage`, `create_invitation`, `accept_invitation`, `my_permissions`,
`create_availability_block`, `create_pooled_block`, `release_availability_block`, `set_pooled_quota`,
`quote_stay`, `create_booking`, `set_booking_status`, `cancel_booking`, `record_payment`, `reverse_payment`.
Each re-checks authorization itself.

## Public sites (migration 11, ADR 0019)

- `property_sites`: one site per property (subdomain unique, closed template key, published flag, content JSON).
  Edited with `site.manage`; guests never read the table.
- `payment_settings`: one row per organization (accepted ways to pay, transfer alias, WhatsApp number, deposit or full,
  hours a transfer booking is held). Read and written only with `payment_accounts.manage`.
- `bookings.status` gains `pending_payment` (with `hold_expires_at`, `source`, `pay_method`). A held booking keeps its
  dates in `unit_occupancy`; expired holds are released by `private.release_expired_holds`, called before every
  availability read or write and by the `expire_held_bookings` job (service role only).
- Guest functions callable without an account (`anon`), scoped by subdomain, returning only what the page shows:
  `site_content`, `site_quote`, `site_create_booking`. Limits: 2 open holds per phone, 200 per organization.
- Panel functions: `save_payment_settings`, `confirm_transfer_payment`; `cancel_booking` also cancels held bookings.
- Migration 12 (ADR 0020): service-role-only functions for the public Mercado Pago checkout (`checkout_prepare`,
  `checkout_attach`, `checkout_discard`, `checkout_release`, `checkout_rotate_tokens`); `record_provider_payment` also
  confirms a booking that is still held; the reserved-subdomain list in the database matches `src/config/brand.ts`.

## Guest accounts (migration 19, ADR 0024)

- `guest_accounts`: one row per guest, `user_id` = the Supabase Auth user. A guest reads and edits only their own row
  (name and phone). Rows are created by `create_guest_account()` after the email is verified, from the person's own
  sign-up data. Refused for the platform owner and for anyone with a membership.
- `guests.guest_account_id` (nullable): links the per-organization guest row to the account. Each organization still
  sees only its own `guests` rows.
- `account_create_booking`: the only way to book from a site. Needs a signed-in guest with a verified email; uses the
  account's data and links the new `guests` row. `site_create_booking` is no longer callable by `anon` or
  `authenticated`.
- `my_guest_bookings`, `my_guest_booking(id)`: the guest's own bookings across organizations. Nobody else can read them
  through these functions.
- `cuenta` joins the reserved subdomains (database and `src/config/brand.ts`).

## Integrity triggers

Plan limits (`max_properties`, `max_users`), last owner protection, owner/membership separation,
immutable system roles, single immutable platform owner row, append-only audit log, row-change auditing
with personal data redacted.
