# CLAUDE.md

Multi-tenant SaaS for managing tourist accommodations (working name: see `src/config/brand.ts`).
One Next.js app + one Supabase project serve every organization.
Read `docs/modules/<module>.md` before touching a module, and `AGENTS.md` before writing Next.js code
(this Next.js version differs from older ones; the bundled docs in `node_modules/next/dist/docs/` are the reference).

## Stack
Next.js 16 (App Router, Cache Components, `src/proxy.ts`) · strict TypeScript · Supabase (Postgres, Auth, Storage)
Tailwind · next-intl · Vercel · Zod · Vitest · SQL tests. Later phases: shadcn/ui, Mercado Pago, Resend, Playwright.

## Non-negotiable rules
1. Every business table has `organization_id`, RLS enabled and a leak test.
2. Never accept `organization_id` from the client: derive it from session or host.
3. Every server action: validate with Zod, then `requirePermission()`, then logic.
4. Only the availability SQL functions write to `unit_occupancy`.
   The `no_overlap` constraint is never changed without an ADR.
5. Individual and pooled inventory share one engine: pooled quota = slot rows in `units`.
   No per-night counters. A stay never spans two slots unless the property enables `allow_split_stays`.
6. Money: integers in minor units + currency code. Never floats.
7. Stays: `daterange [check_in, check_out)`. Dates without time.
8. `payments` (guests) and `billing` (SaaS subscriptions) share no tables or code.
9. Payments are immutable: fix with a reversing entry.
10. Webhooks: verify signature, idempotency by event id, re-fetch from provider.
11. The service-role client is imported only from `lib/supabase/admin.ts` and only by
    platform, webhooks and jobs (ESLint enforces it).
12. Platform owner: exactly one account, stored in `platform_owner` (single row).
    Checked in the proxy, on the server and in the database, with MFA (aal2).
    No second admin, no delegation, no impersonation. Never reference the owner's email in code.
13. Organization roles never grant platform access; the owner account never holds a membership.
14. Guests book with a verified Lagunear guest account (ADR 0024). Guest identity lives apart from panel users:
    its own table, its own session cookie, no memberships, never access to `app` or `admin`.
15. Plan limits and prices are data (`plans`, `plan_features`). Never hardcode them.
16. Product name, domains and sender addresses come from `src/config/brand.ts`. Never hardcode the brand.
17. UI strings live in `messages/<locale>.json`. No hardcoded translatable text.
18. Modules import each other only through `index.ts` (ESLint enforces it).
19. No arbitrary customer code on public sites.
20. Versioned migrations in `supabase/migrations`. Never edit an applied one.
21. Logs never contain personal or financial data: use `lib/logger.ts` only.
22. No new dependencies, modules or features outside the roadmap without asking.
23. Nothing is done until tests pass and it is verified on staging.

## Language
- English: code, tables, files, commits, technical docs.
- Spanish: UI (default locale `es`) and every explanation to the product owner.

## Working agreement
- Work phase by phase (`docs/roadmap/phases.md`). Do not start a phase without explicit approval from the owner.
- New architectural decision: propose it, explain the consequence, record an ADR in `docs/decisions/` and wait for approval.
- Undefined business requirement: ask. Do not invent it.
- The product owner does not code: explain changes in plain Spanish and give concrete steps
  whenever something must be done by hand.

## Commands
- `npm run dev` · `npm run build` · `npm run lint` · `npm run typecheck`
- `npm test` — unit tests (Vitest)
- `npm run test:db` — database tests on a plain PostgreSQL (`DATABASE_ADMIN_URL`), always rolled back
- `npm run bootstrap-owner` — one-time registration of the platform owner

## Map
- `docs/architecture/overview.md` — architecture and host routing
- `docs/database/schema.md` — tables, conventions, RLS
- `docs/security/checklist.md` — controls and how each is tested
- `docs/decisions/` — ADRs
- `docs/roadmap/phases.md` — phases, acceptance criteria, status
