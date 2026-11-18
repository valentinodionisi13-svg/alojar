# Security checklist

Each control names the test that proves it. A control without a test is not done.

| Control | Where | Test |
| --- | --- | --- |
| RLS enabled on every public table | migration 3 | `phase1_core.sql` "rls: every table…" |
| No cross-organization reads | RLS | `phase1_core.sql` "isolation: member of A reads 0 rows of B in <table>" (every tenant table) |
| No cross-organization writes | RLS + composite FKs | `phase1_core.sql` "isolation: A cannot…", "integrity: …composite FK" |
| anon has no access | grants | `phase1_core.sql` "isolation: anon has no access to <table>" |
| Permission resolution and overrides | `private.has_permission` | `phase1_core.sql` "permissions: …", "overrides: …" |
| Property scoping | `property_access` | `phase1_core.sql` "property access: …" |
| No privilege escalation | policies | `phase1_core.sql` "escalation: …" |
| Single platform owner, MFA, step-up | `platform_owner`, `is_platform_owner`, `recent_mfa` | `phase1_core.sql` "platform: …", "step-up: …" |
| No impersonation | policies | `phase1_core.sql` "platform: owner cannot read tenant…" |
| Suspension = read-only; deactivation = no access | `org_is_writable`, `current_org_id` | `phase1_core.sql` "suspension: …", "deactivation: …" |
| Plan limits from data | triggers | `phase1_core.sql` "plan limits: …" |
| Platform dashboard: counters only, owner-only, payments need a recent MFA check | `platform_dashboard`, `platform_organizations_overview`, `platform_record_payment` | `phase6_platform_dashboard.sql` "dashboard: …", "payments: …", "overview: …" |
| Recording payments and saving notes need a code from the last 30 minutes; reversing one asks every time | `require_fresh_mfa` (30 min), `require_strict_mfa` (1 min) | `phase6_platform_dashboard.sql` "fresh code: …" |
| Payments are corrected only with a reversing entry | `platform_reverse_payment`, `reverses_id` | `phase6_platform_dashboard.sql` "reversal: …" |
| Owner's private notes never reach organization owners | `platform_organization_notes` | `phase6_platform_dashboard.sql` "notes: …" |
| Invitation tokens hashed, single use, email-bound | `accept_invitation` | `phase1_core.sql` "invitations: …" |
| Audit trail, append-only, no personal data | triggers | `phase1_core.sql` "audit: …" |
| Area isolation by host | `src/lib/hosts.ts`, `src/proxy.ts` | `src/lib/hosts.test.ts` |
| Logs carry no personal or financial data | `src/lib/logger.ts` | `src/lib/logger.test.ts` |
| Service-role client restricted | ESLint `no-restricted-imports` | `npm run lint` |
| Sign-out scope: `app.` and `cuenta.` end only this browser's session, `admin.` ends every session of the owner, panel and guest sessions never end each other (a local sign-out does not revoke other devices, ADR 0027) | `src/lib/supabase/sign-out.ts`, `sign-out-global.ts`, `signOutPanel`, `signOutGuest`, `signOutPlatform` | `sessions.test.ts`, `sign-out.test.ts` |
| No code calls `.signOut` outside the two helpers, and each sign-out action is reachable only from its own area (guard against honest mistakes; limits listed in ADR 0027) | ESLint `no-restricted-syntax` and `no-restricted-imports` in `eslint.config.mjs` | `sign-out-lint.test.ts` (runs the real configuration) |
| A failed membership lookup is never read as "no organization" or "signed out" in the panel layout | `src/lib/auth/context.ts`, `src/lib/auth/session-errors.ts`, panel layout | `context.test.ts`, `session-errors.test.ts`, `layout.test.ts` |
| Brand not hardcoded | `src/config/brand.ts` | `src/config/brand.test.ts` |
| Guest functions return only public data; held bookings limited per phone and per organization | `site_*` functions | `phase5_public_sites.sql` |
| Public checkout: amount from the booking, token never leaves the server, service role in one file | `checkout-server.ts`, `checkout_*` functions | `phase5_checkout.sql`, `checkout.test.ts` |
| Browser hardening headers on every response (HSTS, nosniff, no framing, referrer, permissions, COOP) | `next.config.ts` `securityHeaders` | checked with `curl -I` on a production build |
| Bot check on guest booking and lookup (fails closed when on) | `src/lib/turnstile.ts`, ADR 0023 | `turnstile.test.ts` |
| Permission catalog in sync with database | `src/modules/access` | `permissions.test.ts` |

## Pending before real customers

- Stage A checks on staging with real Supabase (rule 23): local sign-out revokes only that session and leaves the same account's other browser signed in; the global sign-out in `admin.` ends the account's `app.` session; real error codes for an expired or deleted session; refresh-token reuse between the proxy and the page; guest cookie removal on `cuenta.` and a property site; a panel account at the guest door keeps its panel session and password; the "no organization" and "could not verify access" screens (no redirect loop).
- Temporary Auth errors still read as "signed out" in `src/proxy.ts`, `getGuest()` and `requirePlatformOwner()` (independent task, ADR 0027; not a Stage A regression).
- Content-Security-Policy: try it in report-only mode first, so it cannot break photos, checkout or the booking widget.
- Daily backups (Supabase Pro) and one restore test.
- Uptime monitoring with a phone alert.
- Dependabot alerts on GitHub; `npm audit` was clean on 2026-11-14.
- Rate limit per IP on the public booking and checkout (Vercel firewall rule), on top of the database limits.
- MFA on Supabase, Vercel, GitHub, domain registrar accounts.
- Break-glass procedure for the platform owner (lost MFA, compromised account).
- External security review. Terms of service and privacy policy reviewed by a lawyer.
| Guest account: own row only, panel users and the platform owner cannot become guests, no direct inserts | `guest_accounts`, `create_guest_account` | `phase7_guest_accounts.sql` "account: …", "leak: …" |
| Booking needs a verified guest account; guest data comes from the account, never from the request | `account_create_booking`, revoked `site_create_booking` | `phase7_guest_accounts.sql` "booking: …", `booking-schemas.test.ts` |
| A guest sees only their own bookings; owners see only their organization's | `my_guest_bookings`, `my_guest_booking`, RLS | `phase7_guest_accounts.sql` "mine: …", "leak: …" |
| Guest session cookie apart from the panel cookie; guest host gates every page but sign-in | `src/lib/supabase/cookies.ts`, `src/proxy.ts` | `cookies.test.ts`, `hosts.test.ts` |
