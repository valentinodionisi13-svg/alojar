# Proposed ADR: an independent staging environment

Status: **superseded in part by ADR 0026** (`docs/decisions/0026-staging-and-release-flow.md`) · originally proposed 2026-11-17. Kept as history: the analysis and the cost table are still useful when a hosted staging is reconsidered.

> **Qué sigue vigente y qué no (2026-11-17, decisión del dueño del producto).**
> Hoy NO se va a crear un staging alojado: no hay presupuesto (GitHub Free, Vercel Hobby, Supabase Free con sus 2 proyectos ya ocupados por `alojar-dev` y `picadito`). El staging es **local** (Supabase local + datos sintéticos + CI/E2E) y la promoción es `main → release` (ADR 0026, `docs/architecture/promotion-design.md`).
>
> | Parte de este documento | Estado |
> | --- | --- |
> | Context (estado verificado) | Histórico. Desde entonces: las variables públicas de Supabase salieron de Preview (solo Production), ver R-01 |
> | Decision 1 (segundo proyecto Supabase `lagunear-staging`, renombrar `alojar-dev`) | **No aplica ahora.** `alojar-dev` sigue siendo producción, sin renombrar |
> | Decision 1, "own platform owner via `bootstrap-owner`" | **Desactualizado.** `bootstrap-owner` solo comprueba a la persona e imprime la sentencia SQL; nunca escribe |
> | Decision 2 (Production Branch = `production`, staging = Preview de `main`) | **Reemplazado:** la rama de producción se llama `release` y `main` no publica |
> | Decisions 3-4 (dominio y recursos separados de staging) | Solo si algún día existe un staging alojado |
> | Decision 5 (reconciliar historial de migraciones) | **No aplica ahora.** No se modifica el historial; `db push` y `migration repair` quedan prohibidos contra producción |
> | Decision 6 (rutina de promoción y checklist) | **Reemplazado** por `promotion-design.md`; el checklist de aceptación sigue como guía manual |
> | Decision 7 (costos), D1 y D3-D7 | Históricos. No se contrata GitHub Pro/Team/Vercel Pro/Supabase Pro por ahora |
> | Criterios de aceptación 3, 4 y 7 (comparar con staging, e2e contra la URL de staging, restaurar backup) | No aplican sin staging alojado; la regla 23 se lee como "local + CI + E2E" |
>
> **Limitaciones aceptadas:** GitHub Free no permite proteger ramas en repos privados (el control es un procedimiento, no un candado); Vercel Hobby **no es apto para el lanzamiento comercial**; Supabase Free **no tiene backups automáticos** y pausa proyectos inactivos.
Proposed number (historical): 0026. That number now belongs to `docs/decisions/0026-staging-and-release-flow.md`, which records what was actually decided; this file is NOT moved and is not an ADR any more.
Origin: `AUDITORIA_INTEGRAL_LAGUNEAR.md`, findings R-01, R-02, R-10 and the phase plan in `docs/audit/IMPLEMENTATION_ROADMAP.md`.

## Resumen para el dueño del producto (español)

**El problema.** Hoy Lagunear tiene un solo "mundo": un proyecto de Supabase y un proyecto de Vercel que son a la vez el lugar donde se prueba y el lugar donde van a vivir los clientes. Cada cambio se despliega directo a producción y cada migración se aplica sobre la base real. Con la base casi vacía eso no duele. Con clientes y dinero real, una prueba equivocada puede romper reservas o mezclar datos.

**La propuesta.** Crear un segundo "mundo" idéntico pero separado, llamado **staging**: su propia base, sus propios usuarios, su propio Mercado Pago de prueba, sus propios mails y su propio dominio. Todo cambio se prueba primero en staging y recién después se promueve a producción con una rutina fija y verificable.

**Lo que cuesta.** Estimación mensual, a confirmar en cada página oficial: unos **US$35 de Supabase** (en vez de US$25 por una sola base) más **US$20 de Vercel Pro**, que de todos modos hace falta para uso comercial. Con GitHub Pro y un segundo dominio, entre US$55 y US$80 por mes (ver sección de costos).

**Lo que te pido decidir.** Si aceptás esta propuesta, el dominio de staging (recomiendo uno separado), el plan de Supabase para staging, y cómo se reconcilia el historial de migraciones. Está en la sección "Open decisions".

**Aviso.** Este documento solo propone. No crea ningún proyecto, no toca ninguna base ni ninguna configuración.

---

## Context

Verified on 2026-11-17 (read-only):

- One Supabase project (`alojar-dev`, region sa-east-1, Postgres 17) serves production. It has no Supabase branches. It holds 1 organization, 1 property, 0 bookings, 0 payments and 0 connected payment accounts.
- One Vercel project (`alojar`) with no custom environments (the account limit for them is 0). `lagunear.com.ar` and `*.lagunear.com.ar` are attached to Production. Every push to `main` creates a production deployment, including pushes whose CI failed (commit `fa69d99`, run 50).
- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` exist for **Production and Preview**, so a preview deployment talks to the production database. Secrets (`SUPABASE_SECRET_KEY`, `PAYMENT_TOKEN_KEY`, `RESEND_API_KEY`, `CRON_SECRET`) are Production-only and `Sensitive`.
- Migrations are applied to the live database with `apply_migration`. The recorded versions differ from the repo file names, and the repo has 1 file for plan prices where the database has 2 migrations (table below).
- CI already rebuilds a throwaway local Supabase for the database and browser tests. It covers neither integrations (Mercado Pago, mail, domains) nor cookies across subdomains.
- CLAUDE.md rule 23 ("verified on staging") cannot be met today.
- `src/config/brand.ts` already reserves the subdomains `staging` and `dev`.

## Decision drivers

1. Prove every change away from customer data before it reaches production.
2. Absolute separation: no shared database, user, key, payment account, mail sender or cookie between staging and production.
3. A promotion routine one person can run, verify and undo.
4. Keep cost and operating load proportionate to a solo operator.
5. No change of the architecture in ADR 0001 (modular monolith, one app, one Supabase project **per environment**).

## Options considered

| Option | Verdict |
| --- | --- |
| A. Second Supabase project + Vercel Preview with its own variables (this proposal) | **Recommended.** Full data separation, simple model |
| B. Supabase Branching (database branches per Pull Request) | Possible later. Ties staging to the production project, adds per-branch cost, and does not isolate auth users or secrets as cleanly. Availability and price to be verified |
| C. Local-only staging (Supabase CLI and Docker) | Already exists in CI. Does not exercise Mercado Pago, mail, wildcard domains or cookies, so it cannot replace staging |
| D. Keep a single environment | Rejected: it leaves R-01 open |

## Decision (proposed)

### 1. Supabase

- Create a **second project**, `lagunear-staging`, in the same region as production (verify the region choice at creation). Apply the repo migrations from scratch with the Supabase CLI, so its history matches the repo file names.
- Staging gets its own Auth users, Storage bucket (`site-media`), SMTP settings, Auth URL configuration, rate limits and, when it exists, its own CAPTCHA configuration.
- **Optionally rename** the existing project from `alojar-dev` to a production name such as `lagunear-prod`. Verify first that renaming does not change the project reference or API URL; the name is only a label. Open decision D6.
- **Seed data is synthetic only.** Use `supabase/demo/seed.sql` and the e2e seed pattern (`@e2e.invalid` addresses). **Production data is never copied to staging**: it contains guests' personal data (Ley 25.326).
- Staging has its **own platform owner** (rule 12): a separate Auth user created with `scripts/bootstrap-owner.ts` against the staging project, with its own MFA. The owner's address never appears in code.

### 2. Vercel

- Keep **one Vercel project** and make production explicit: Production Branch = `production` (a branch moved only by a deliberate promotion), as in the Fase A runbook task A3.
- **Staging is the Preview environment of branch `main`.** Environment variables are scoped to Preview, with the staging values. Vercel supports scoping a Preview variable to a Git branch; verify in the interface.
- **Remove the current Preview-scoped copies of the production Supabase URL and key.** After this change no preview deployment can reach the production database. This is the key fix for R-01.
- Secrets (`SUPABASE_SECRET_KEY`, `PAYMENT_TOKEN_KEY`, Mercado Pago and Resend keys) exist for Preview **only on branch `main`**. Pull Request previews receive only the public staging values. CI builds already pass with placeholders, so previews do not need secrets to build.
- Vercel cron runs only on Production. Staging needs `expire_held_bookings` triggered by hand or by another scheduler; document this as a known difference.
- Keep Vercel Authentication on for default `*.vercel.app` preview URLs. A custom staging domain is public by nature; see section 3 for the consequences.

### 3. Staging domain

`brand.rootDomain` drives host routing (`app.`, `admin.`, `cuenta.`, and one level of site subdomains). Staging needs its own root domain. Two options:

| Option | Example | For | Against |
| --- | --- | --- | --- |
| **A. Separate registrable domain (recommended)** | `lagunear-staging.com.ar` (or similar) | **Cookies cannot cross**: production's guest cookie is set for `.lagunear.com.ar`, so under option B production session tokens would be sent to staging hosts. Independent wildcard certificate and DNS. Clean mail-domain separation | Extra domain registration cost (verify price at NIC Argentina or the chosen registrar). Needs 2FA on one more account |
| B. Subdomain root | `staging.lagunear.com.ar` (then `app.staging.…`, `<name>.staging.…`) | No extra domain cost | A production guest cookie (`Domain=.lagunear.com.ar`, name `sb-guest-auth`) would be **sent to staging**: a lower-trust environment would receive production session tokens from any tester who also uses production. Needs a nested wildcard certificate (verify how the current `*.lagunear.com.ar` certificate was issued) |

Either way:

- Staging sets `NEXT_PUBLIC_ROOT_DOMAIN` to its root, so `resolveHost` and the host-only cookies follow it.
- Staging is publicly reachable, so it must hold **synthetic data only**, show a visible "staging" marker in the brand name (`NEXT_PUBLIC_BRAND_NAME`), and ask search engines not to index it (a code change, proposed separately; rule 22).
- Mercado Pago, Resend and Turnstile each get an allowed-host entry for the staging domain.

### 4. Absolute separation, by resource

| Resource | Production | Staging | Rule |
| --- | --- | --- | --- |
| Postgres + Auth users | `lagunear-prod` | `lagunear-staging` | Never share. Never copy data staging↔prod |
| Platform owner | the real owner account | a separate account | Rule 12 holds per environment |
| `SUPABASE_SECRET_KEY` | prod only | staging only | Never in Preview of other branches |
| `PAYMENT_TOKEN_KEY` | prod only | **a different key** | A shared key would let one environment decrypt the other's Mercado Pago tokens |
| Mercado Pago | real credentials, real accounts | **sandbox**: test application/test users | No real card or real seller account in staging |
| Webhook URL and secret | `app.<prod domain>/api/webhooks/mercadopago`, its own secret | staging URL, its own secret | Different `MERCADOPAGO_WEBHOOK_SECRET` |
| Resend API key | prod key | **separate key** limited to the staging sender | See "Mail" below |
| Turnstile widget | prod hostnames | separate widget, staging hostnames | Or Cloudflare's published test keys |
| `CRON_SECRET` | prod | different | |
| Supabase Auth URLs / redirects | prod hosts only | staging hosts only | |
| Backups | enabled (Pro) | optional | |

**Mercado Pago sandbox.** Mercado Pago documents test accounts (a seller and a buyer from the same country) created in the developer panel, with test credentials and a test order flow. Argentina's page and the Checkout Pro pages word the credential labels differently ("production credentials of the test user" vs "test credentials"), so the exact steps must be confirmed in the panel before use. Not needed to accept this ADR; needed in Phase D.

**Mail.** Staging must never email real people. Proposed rules, in order of strength:

1. A separate Resend API key, sender address and, if the plan allows more than one domain, a separate sending domain. Resend's free plan reportedly allows a single domain: verify; the alternative is a distinct sender address on the same domain with a restricted key.
2. Testers use addresses the owner controls (plus-addresses, or Resend's test addresses).
3. **Follow-up (code, needs approval under rule 22):** a recipient allow-list when the environment is not production, so a mistake cannot reach a real inbox.

### 5. Migrations and reconciliation of the current history

**Applied history vs repo** (✅ taken from `list_migrations`, 2026-11-17):

| Repo file | Applied name | Applied version |
| --- | --- | --- |
| 20261111000001_core_schema | core_schema | 20261111175103 |
| 20261111000002_functions_and_triggers | functions_and_triggers | 20261111175146 |
| 20261111000003_rls_and_grants | rls_and_grants | 20261111175217 |
| 20261111000004_rpc_functions | rpc_functions | 20261111175311 |
| 20261111000005_seed_permissions_and_plans | seed_permissions_and_plans | 20261111175313 |
| 20261111000006_profile_email | profile_email | 20261111182719 |
| 20261111000007_accommodations | accommodations | 20261111223953 |
| 20261111000008_bookings | bookings | 20261111234821 |
| 20261111000009_payments | payments | 20261112001458 |
| 20261111000010_mercadopago | mercadopago | 20261112125248 |
| 20261111000011_public_sites | public_sites | 20261112133207 |
| 20261111000012_public_checkout | public_checkout | 20261112142417 |
| 20261111000013_booking_lookup | booking_lookup | 20261112190121 |
| 20261111000014_site_media | site_media | 20261112215312 |
| 20261114000001_plan_prices | **two**: set_plan_monthly_prices_and_domains + set_business_plan_price_150k | 20261114221310 + 20261114221717 |
| 20261114000002_platform_dashboard | platform_dashboard | 20261114223302 |
| 20261114000003_payment_reversals_and_fresh_mfa | payment_reversals_and_fresh_mfa | 20261114224203 |
| 20261114000004_mfa_window_thirty_minutes | mfa_window_thirty_minutes | 20261115023444 |
| 20261116000001_guest_accounts | guest_accounts | 20261116191836 |

**The plan-price difference, verified by reading the applied SQL:** the database ran two migrations. The first set the `business` price to 10,000,000 minor units and the second corrected it to 15,000,000. The repo has **one consolidated, idempotent file** (its own header says so) that ends in the same state: starter 5,000,000, professional 7,000,000, business 15,000,000, and custom-domain limits 1, 3 and 10. The final data is identical. It is not a content error; it is a different history, and it must be recorded so nobody "fixes" it later by editing an applied migration (rule 20).

**Reconciliation procedure (proposed, each step needs approval):**

1. **Freeze** production schema changes during the reconciliation.
2. **Capture a baseline**: a schema-only dump of production and the catalog queries used in the audit (read-only).
3. **Build staging from the repo** (`supabase db push` against the staging project). Its history then equals the repo file names.
4. **Compare schemas** (staging vs production dump): functions, grants, policies, triggers, indexes, constraints. Expected differences: none, **except** the privilege drift documented in `docs/audit/R02_PERMISSION_REMEDIATION.md`, which must show up as the difference that the R-02 migration removes. Any other difference blocks the next step and is investigated first.
5. **Decide how production's history is aligned** (open decision D7):
   - **Option 1, recommended:** repair the *metadata* table so production's recorded versions equal the repo file names (`supabase migration repair`), **after** a verified backup, with the owner's explicit approval at that moment. No schema or data changes.
   - **Option 2:** leave production's history alone and add the mapping above to the docs. Cheaper, but then `db push` against production would see "pending" migrations and could try to re-apply them. **Rule: never run `db push` against production while using Option 2.**
6. From then on, every change is **a new migration file** applied to staging first, then to production through the promotion routine. Rule 20 stands: applied migrations are never edited.

### 6. Promotion procedure (staging → production)

Branch model: `main` is the integration branch and **is staging**; `production` is what customers run.

1. Work on a feature branch. Open a Pull Request to `main` (only when the owner asks). CI must be green (`checks`, `e2e`); the owner merges.
2. Vercel deploys `main` as the staging preview. If the change has a migration: apply it to **staging** first (CLI, with the owner's approval).
3. **Staging acceptance checklist** (below) is run and its evidence saved.
4. **Production gate.** The owner confirms: staging checklist passed; CI green on the exact commit; a recent production backup exists; for migrations, the migration was applied to staging and passed the post-apply catalog checks.
5. If there is a migration, **apply it to production first** (with the owner's explicit "ok"), then run the post-apply catalog checks. Migrations are written to be backward compatible with the running code (expand first, remove later), so the order "database first, then code" is safe.
6. Promote the code: merge `main` into `production` (no edits). Vercel deploys to the domain.
7. Smoke test on production (login panel, public site, a booking lookup). Record evidence.
8. **Rollback.** Code: Vercel Instant Rollback to the previous deployment (verified candidates exist). Database: a **forward-fix migration** (never edit an applied one); for data loss, restore from backup (rehearsed in Phase F).

**Staging acceptance checklist** (minimum): panel login with MFA; accommodation/rate/booking story from the e2e suite; public booking with a verified guest account; booking lookup; Mercado Pago sandbox payment and webhook (once Phase D exists); mail received in the test inbox; platform-owner screens; the post-apply privilege catalog queries.

### 7. Cost and plan limits (monthly estimates, to confirm on each vendor's page)

Prices come from vendor pages and third-party summaries found on 2026-11-17 and **may be out of date**. They are orders of magnitude, not quotes.

| Item | Estimate | Notes and limits |
| --- | --- | --- |
| Supabase Pro | US$25 per organization | Includes about US$10 of compute credit (one Micro project). Each extra project adds its own compute (about US$10 for Micro). Spend cap on by default |
| Supabase second project (staging) | about US$10 of extra compute, so production + staging ≈ **US$35** in total (US$25 plan + 2 × US$10 compute − US$10 credit) | Official billing example: 3 Micro projects = US$45. Daily backups with 7-day retention are listed for Pro (verify). **Point-in-Time Recovery is a separate add-on of roughly US$100 per project per month** per Supabase's own example: **not part of this proposal** |
| Staging as a Free project in a *separate* Supabase organization | US$0 | The project may pause after inactivity, has limited resources and no backups. Acceptable only if staging is rarely used. Decision D3 |
| Vercel Pro | about US$20 per seat | **Needed anyway**: Hobby is restricted to personal, non-commercial use. Staging adds only build minutes and Preview usage. Hobby also caps firewall rules very low |
| GitHub Pro (or Team) | a few US$ per month, **verify** | Required to enforce branch rules on a **private** repository |
| Second domain for staging | annual fee, **verify** at the registrar | Only for option A in section 3 |
| Resend | Free plan: 100 emails/day, about 3,000/month, reportedly 1 domain. Pro about US$20 | A second sending domain may force Pro. Not required if staging uses a restricted key and a distinct sender address |
| Cloudflare Turnstile | free (ADR 0023 records it as free) | Re-verify; one extra widget for staging |
| Mercado Pago sandbox | no cost expected | Verify |

**Order of magnitude:** about **US$55–80 per month** in total for the product (Supabase ×2 ≈ 35, Vercel Pro ≈ 20, GitHub Pro a few, optionally Resend Pro 20 and a domain), of which only about **US$10–15 are caused specifically by having staging**. Exchange rate effects on ARS are not modelled.

### 8. Rules and ADRs affected

- Rule 23 becomes achievable. Rule 20 is reinforced (new section 5). Rule 12 applies once per environment. Rule 16: staging uses its own `NEXT_PUBLIC_BRAND_NAME`.
- ADR 0013 (host routing) is unchanged: staging reuses it with another root domain.
- ADR 0001 is unchanged: still one app and one Supabase project **per environment**.
- Rule 22: the staging indicator, the robots directive and the mail allow-list are small code changes that need the owner's approval before they are made.

## Risks of running both environments

| Risk | Mitigation |
| --- | --- |
| Staging pointed at production (or the reverse) by a wrong variable | Distinct names and values per environment; Preview has no production values; a checklist step compares the Supabase URL seen by each deployment with the expected project |
| An accidental migration on production | Promotion routine; backup first; `db push` forbidden against production until history is reconciled |
| Configuration drift between environments | Same migrations, same seed procedure, a quarterly catalog comparison using the audit queries |
| Production hotfix made directly in the dashboard | Rule: all changes are migrations; dashboard edits are recorded and back-ported the same day |
| Real emails sent from staging | Separate key and sender; test inboxes; recipient allow-list (follow-up) |
| Staging is public | Synthetic data only; visible marker; no indexing; separate Turnstile widget |
| Session cookie crossover | Option A (separate domain) removes it; option B needs a different cookie name per environment (code) |
| Extra work for one operator | The routine has 8 steps; most are clicks; documented and rehearsed once |
| Cost creep | Review monthly; spend cap stays on; staging can move to a Free organization if idle |
| Sandbox behaves differently from production | Phase D includes one controlled real payment with a minimal amount before the pilot |
| Vercel cron absent in staging | Documented difference; manual trigger |
| Build-time public variables | `NEXT_PUBLIC_*` values are baked at build: after changing them, redeploy and confirm the build actually ran again |

## Consequences

- Every change gets one safe rehearsal before customers see it.
- A migration has a documented path and a rollback.
- There is a second set of secrets to store, rotate and protect, and more cost.
- The first promotion will be slower while the routine is learned.

## Acceptance criteria (verifiable, for when the ADR is executed)

1. No Vercel Preview variable points to the production Supabase project (listing of variable names and project references, without values).
2. Staging and production use different values for `SUPABASE_*`, `PAYMENT_TOKEN_KEY`, `CRON_SECRET`, `MERCADOPAGO_*`, `RESEND_API_KEY`, `TURNSTILE_*` (names listed, values never printed).
3. Schema comparison staging vs production shows only the known R-02 privilege difference.
4. The existing database test suite passes against staging, and the e2e suite passes against the staging URL.
5. A change that fails CI cannot reach `production` (rehearsed with a throwaway branch).
6. One full promotion rehearsal, with evidence.
7. A production backup restored into a scratch project (Phase F), with the time it took.

## Open decisions (for the product owner)

| ID | Decision | Recommendation |
| --- | --- | --- |
| D1 | Upgrade GitHub to enforce branch rules | Yes, if the price is low |
| D3 | Staging in the same Pro organization, or a separate Free organization | Same Pro organization (stable, representative) unless cost matters more |
| D4 | Staging domain: separate (A) or subdomain (B) | A |
| D5 | Staging mail: separate key and sender, or a second Resend domain | Separate key and sender |
| D6 | Rename `alojar-dev` after staging exists | Yes, as a label change, after verifying the URL stays the same |
| D7 | Align production history (repair) or only document it | Repair, after a verified backup |

## Not decided here

How `ADR_STAGING.md` is numbered or moved; the staging domain name; the exact variable values. None of this is accepted, scheduled or executed.

## Sources (2026-11-17)

- Vercel, Git and production branch: https://vercel.com/docs/git
- Vercel, Deployment Checks: https://vercel.com/docs/deployment-checks
- Vercel, fair use (Hobby is non-commercial): https://vercel.com/docs/limits/fair-use-guidelines
- Supabase pricing: https://supabase.com/pricing.md
- Supabase billing FAQ: https://supabase.com/docs/guides/platform/billing-faq
- Supabase, Point-in-Time Recovery usage: https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery.md
- Resend pricing: https://resend.com/pricing
- Mercado Pago, integration test (Argentina): https://mercadopago.com.ar/developers/en/docs/order/online-payments/integration-test
- GitHub, protected branches: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
