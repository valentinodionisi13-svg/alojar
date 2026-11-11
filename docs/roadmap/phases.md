# Roadmap and status

Full analysis and acceptance criteria: Phase 0 document (owner's review doc, in Spanish).
Phases: 0 architecture · 1 SaaS core · 2 accommodations · 3 booking engine · 4 payments ·
5 public sites · 6 dashboard and operations · 7 automations.

## Phase 1 — SaaS core (approved 2026-11-11, in progress)

| Item | Status |
| --- | --- |
| Schema, RLS, grants, helper functions, triggers | Done, tested on PostgreSQL 16 |
| Permission catalog, system roles, three plans (provisional limits) | Done |
| Platform owner model (single row, MFA, step-up) | Done in database and proxy |
| Invitations (hashed token, email-bound) | Done in database |
| Audit log | Done |
| Database tests (isolation, permissions, escalation, limits, audit) | Done: `npm run test:db` |
| App skeleton: brand config, i18n, Supabase clients, auth context, host proxy, logger, errors | Done |
| Migrations applied to the Supabase dev project (`alojar-dev`, PostgreSQL 17) | Done 2026-11-11: structure fingerprint identical to the repo, smoke test passed on real Supabase Auth, security advisor clean except 7 intentional notices (RPC functions that re-check authorization) |
| Auth screens: sign-in, MFA enrollment/challenge, invitation acceptance | Pending |
| Super Admin screens: organizations, plans, subscriptions, audit | Pending |
| Organization panel: users, roles, property access, properties, settings | Pending |
| End-to-end tests (Playwright) and staging deployment on Vercel | Pending |

Phase 1 is closed only when every acceptance criterion is demonstrated on staging.
