# 0026. Local staging and a manual `main → release` promotion

Status: **accepted for documentation and local protections (F0, F1)** · 2026-11-17 · approved by the product owner
the same day. **The promotion workflow, the CI changes and every Vercel / GitHub setting are NOT approved and NOT
built.** They are designed in `docs/architecture/promotion-design.md` and each one waits for its own approval.

Supersedes in part: `docs/architecture/ADR_STAGING.md` (the proposal for a hosted staging). That file stays as
history; its banner says which parts no longer apply.

## Resumen para el dueño del producto (español)

**Qué se decidió.** Mientras no haya presupuesto, el "staging" es **tu computadora con Supabase local y datos
inventados**, más las pruebas automáticas de GitHub (CI y E2E). No hay un segundo proyecto en la nube.

**Cómo llega un cambio a producción.** `main` es la rama de integración y **no publica nada**. Producción sale
únicamente de una rama llamada `release`, que solo se mueve con una acción manual y explícita: "promover el último
commit de `main`" (nunca uno anterior), comprobando que ese commit pasó `checks` y `e2e`.

**Lo que hay que saber con honestidad.** Con GitHub Free no se puede *impedir* técnicamente un push directo a
`release`: el control es un procedimiento con verificaciones, no un candado. Vercel Hobby **no es apto para el
lanzamiento comercial** (es solo uso personal no comercial). Supabase Free **no hace backups automáticos** y pausa el
proyecto por inactividad. Nada de esto se resuelve con este ADR: queda registrado como riesgo aceptado hasta que se
decida otra cosa.

## Context

- Production is one Supabase project (`alojar-dev`, kept under that name) and one Vercel project (`alojar`). Today
  every push to `main` deploys to production.
- The product owner decided (2026-11-17): GitHub Free only, Vercel Hobby temporarily, no additional paid services,
  `picadito` is not touched, `alojar-dev` stays as production without renaming or changing its migration history.
- A hosted staging is not possible at zero cost: the Supabase Free plan allows two projects and both slots are used
  (`alojar-dev` and `picadito`).
- Rule 23 says "nothing is done until tests pass and it is verified on staging". There is no hosted staging.

## Decision

1. **Staging is local.** The local Supabase stack (`supabase start`) with synthetic data (`@e2e.invalid` /
   `@demo.invalid` addresses, `supabase/e2e` and `supabase/demo` loaders) plus CI (`checks`, `e2e`). No hosted
   Supabase project is created until the project limit and its cost are resolved (a new decision).
2. **Rule 23 is read, temporarily, as "verified locally + CI + E2E".** It goes back to its original wording
   (verified on a hosted staging) when a hosted staging exists.
3. **Branch roles.** `main` = integration; it must not publish to production. `release` = the only branch that
   production deploys from, moved only by the promotion routine.
4. **Promotion is manual, explicit, and only of the current HEAD of `main`.** Promoting an older commit is not
   allowed. The commit must have passed `checks` and `e2e`. `release` only moves forward (fast-forward), never
   backwards or sideways. Design: `docs/architecture/promotion-design.md`.
5. **Local tooling talks only to the local stack; the one remote tool is read-only and must be told its target.**
   Seed scripts and database tests accept only `localhost`, `127.0.0.1` and `::1` (allow-list, fail closed):
   `scripts/lib/local-only.ts`, used by `scripts/seed-dev-user.ts`, `scripts/test-db.sh` and `supabase/tests/seed_guards.sh`
   (every URL given to `psql` is rebuilt from the validated parts), covered by `scripts/local-only.test.ts`. The browser
   tests (`e2e/target-guard.ts`) accept only `localhost` and `127.0.0.1`: the former `E2E_ALLOWED_HOST` is removed.
   `bootstrap-owner` stays remote by design, read-only, and refuses unless the operator confirms the project ref in
   `PLATFORM_OWNER_EXPECTED_PROJECT_REF`. A test scans the repository's files for `supabase link`, `db push`, `--linked`,
   `--db-url` and `migration repair`; it does not (and cannot) block a command someone types by hand. `supabase/.temp` is git-ignored.
6. **Production migrations stay manual**, one at a time, with the owner's approval (rule 20).
   The promotion of code does not apply migrations.
7. **Node 26 is the standard runtime** (added 2026-11-18, M1 stage 1). `package.json` declares `engines.node: "26.x"`, CI
   (`checks` and `e2e`) uses `node-version: 26`, and the Vercel project is already set to `26.x`, so CI tests the version
   production runs. `scripts/ci-workflow.test.ts` fails if CI drifts from it. Not part of this stage: `@types/node`,
   `package-lock.json`, and any Vercel or Supabase setting. The project has not yet been run on Node 26 in CI;
   that is verified when the workflow first runs on GitHub.

## Known limits (accepted, not solved)

### GitHub Free (private repository)
- Branch protection and rulesets are not available on private repositories (the API answers "Upgrade to GitHub Pro
  or make this repository public"). Nobody with write access is *technically* prevented from pushing to `main` or
  `release`, from running the workflow from another branch with an edited workflow file, or from skipping CI.
- Environments with required reviewers or their own secrets are public-repository-only on Free.
- A push made with `GITHUB_TOKEN` does not start other workflows (documented). The design must not depend on it.
- Consequence: the promotion is a verified *procedure* run by one trusted owner, not an enforced gate.
  Enforcement needs GitHub Pro/Team or a public repository. Not contracted.

### Vercel Hobby
- Hobby is for personal, **non-commercial** use. **It is not considered fit for the commercial launch.** Moving to
  a plan that allows commercial use is a business decision that must be taken before charging customers.
- Rollback on Hobby only reaches the previous production deployment.
- A redeploy from the Vercel dashboard or CLI bypasses any gate in this repository.
- Vercel Deployment Checks and per-environment protections are not assumed to be available on Hobby.

### Supabase Free (production database `alojar-dev`)
- **Free projects do not get automatic backups** and are paused after about a week of low activity.
  A paused production database takes the product down. Until a plan with backups is chosen, any change that could
  lose data must be preceded by a manual export, and the risk is accepted knowingly.
- The recorded migration history of `alojar-dev` (20 versions) does not match the repo file names (19 files). It is
  left as it is. **`supabase db push` and `supabase migration repair` are forbidden against production.**

## Consequences

- The owner can see, in one place, how a change reaches customers and what is *not* guaranteed.
- No money is spent and no remote setting changes with this ADR.
- Phases that say "demonstrated on staging" in `docs/roadmap/phases.md` are read through decision 2 until a hosted
  staging exists.
- The first real promotion (creating `release`, switching the Vercel Production Branch) is a separate approval
  and happens only after the mechanism is rehearsed away from production.

## Not decided here

Whether the push to `release` or a Deploy Hook starts the Vercel build; whether `ignoreCommand` or
`git.deploymentEnabled` is used (open points listed in `promotion-design.md`, resolved by a rehearsal); when and
how to pay for Hobby/Free upgrades; a hosted staging.
