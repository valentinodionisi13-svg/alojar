# CLAUDE.md

Multi-tenant SaaS for managing tourist accommodations (working name: see `src/config/brand.ts`).
One Next.js app + one Supabase project serve every organization.
Read `docs/modules/<module>.md` before touching a module, and `AGENTS.md` before writing Next.js code
(this Next.js version differs from older ones; the bundled docs in `node_modules/next/dist/docs/` are the reference).

## Stack
Next.js 16 (App Router, Cache Components, `src/proxy.ts`) · strict TypeScript · Supabase (Postgres, Auth, Storage)
Tailwind · next-intl · Vercel · Zod · Vitest · SQL tests. Later phases: shadcn/ui, Mercado Pago, Resend, Playwright.
Runtime: **Node 26** is the project standard (ADR 0026): `engines.node` is `26.x` in `package.json`, CI uses `node-version: 26`, and Vercel is set to `26.x`.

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
23. Nothing is done until tests pass and it is verified on staging. While no hosted staging exists, "staging" means
    local Supabase + CI + E2E (ADR 0026). Rule 23 returns to its original wording when a hosted staging exists.
24. Tooling that writes to a database or runs the browser tests talks only to the LOCAL stack, and the one tool that
    reads a remote project (`bootstrap-owner`) must be told which project it is for. What this does and does not
    guarantee is in "Environments and release flow" below. Never run `supabase link`, `db push`, `db reset --linked`,
    `--db-url` or `migration repair` against production (`alojar-dev`): this is a rule for people and agents, not a lock.

## Language
- English: code, tables, files, commits, technical docs.
- Spanish: UI (default locale `es`) and every explanation to the product owner.

## Environments and release flow (ADR 0026)
- **Local = staging**: `supabase start` + synthetic data (`@e2e.invalid` / `@demo.invalid`) + CI (`checks`, `e2e`). No hosted staging exists.
- **`main`** is integration and must not publish to production. **`release`** is the only branch production deploys
  from, moved only by an explicit manual promotion of the **current HEAD of `main`** that passed `checks` and `e2e`.
  Design: `docs/architecture/promotion-design.md`. **Not built yet**: today the Vercel Production Branch is still
  `main` and no `release` branch exists. Do not create either without the owner's approval.
- **Known limits (accepted)**: GitHub Free cannot protect branches in a private repo (the control is a procedure, not
  a lock); **Vercel Hobby is not fit for the commercial launch** (non-commercial use only); **Supabase Free has no
  automatic backups** and pauses idle projects. `alojar-dev` is production: its migration history does not match
  the repo files and is not modified. `picadito` is not part of this project and is never touched.
- Production migrations are applied by hand, one at a time, with the owner's approval.

### What the local-only protections cover (rule 24), stated exactly
- **Runtime guards (they run inside the tool and refuse before connecting):**
  `scripts/lib/local-only.ts` in `seed-dev-user`, `scripts/test-db.sh` and `supabase/tests/seed_guards.sh` accepts only
  `localhost`, `127.0.0.1` or `::1`, and every URL given to `psql` is rebuilt from the validated parts (the database must be
  named in the URL; none is derived by cutting strings). `e2e/target-guard.ts` accepts only `localhost` or `127.0.0.1` for the
  browser tests and refuses production explicitly; **there is no setting that allows a remote host** (`E2E_ALLOWED_HOST` was
  removed and is refused if still set).
- **What the tests check:** the guards against local, remote, invalid and missing values; that the scripts refuse before
  `psql` is called; and a *static scan of the repository's files* (`scripts/`, `e2e/`, `supabase/`, `.github/`,
  `package.json`) for `supabase link`, `db push`, `--linked`, `--db-url`, `migration repair`, hosted Supabase hosts and the
  production project reference. They inspect files; they do not watch what anyone runs.
- **What stays technically open (no mechanism blocks it):** a command typed by hand or run by an agent (`supabase link`,
  `psql` with a remote URL, `supabase db push`), the Supabase dashboard / MCP / API, a Vercel redeploy, a push to any branch,
  and anything outside the files scanned. These depend on the owner's approval and on the rules in this file.
- **Remote exceptions, after ADR 0026:** the former one for E2E is closed. The only tool that talks to a remote project by
  design is `bootstrap-owner`: it is **read-only** (an Auth lookup, no writes, no SQL), it prints the host and project ref it
  detected, and it **refuses unless `PLATFORM_OWNER_EXPECTED_PROJECT_REF` equals that ref** (copy it from the Supabase
  dashboard, not from `.env.local`; `local` for the local stack). It cannot verify a custom domain, so it refuses those.
  The service-role key still sits in the shell's environment for that run: that is a limit of the approach, not of the guard.

## Working agreement
- Work phase by phase (`docs/roadmap/phases.md`). Do not start a phase without explicit approval from the owner.
- New architectural decision: propose it, explain the consequence, record an ADR in `docs/decisions/` and wait for approval.
- Undefined business requirement: ask. Do not invent it.
- The product owner does not code: explain changes in plain Spanish and give concrete steps
  whenever something must be done by hand.

## Commands
- `npm run dev` · `npm run build` · `npm run lint` · `npm run typecheck`
- `npm test` — unit tests (Vitest)
- `npm run test:db` — database tests on a plain **local** PostgreSQL (`DATABASE_ADMIN_URL`; any non-local host is refused), always rolled back
- `npm run seed-dev-user` — creates a sign-in on the **local** Supabase only (any other host is refused)
- `npm run bootstrap-owner` — with `PLATFORM_OWNER_USER_ID` and `PLATFORM_OWNER_EXPECTED_PROJECT_REF`: identifies the Supabase project, checks the owner's account and prints the SQL statement to register it; it never writes (the owner is registered once, by pasting the statement)
- `npm run test:e2e` — browser tests; only against the local Supabase (`localhost` / `127.0.0.1`)

## Map
- `docs/architecture/overview.md` — architecture and host routing
- `docs/database/schema.md` — tables, conventions, RLS
- `docs/security/checklist.md` — controls and how each is tested
- `docs/decisions/` — ADRs (0026: local staging and `main → release`)
- `docs/architecture/promotion-design.md` — promotion design (not implemented)
- `docs/roadmap/phases.md` — phases, acceptance criteria, status
