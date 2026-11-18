# Promotion `main → release`: design (NOT implemented)

Status: **design only**, 2026-11-17. Nothing here exists yet: no workflow, no `release` branch, no Vercel setting.
Context and decision: `docs/decisions/0026-staging-and-release-flow.md`. This document answers the seven technical
corrections requested for phases F2 and F3 and replaces the earlier v2 plan where they differ.
Evidence labels used in this document (every claim that matters carries one):
- **[V]** verified here: read in this repository or observed in this session's read-only checks.
- **[D]** documented by the provider (GitHub, Vercel) in the pages named in the text; not exercised by us.
- **[P]** pending test in the F4 rehearsal; the design is written so that a "no" does not break it (it fails closed).
(An earlier draft used one label, **[H]**, for both [V] and [D]; they are separated below.)

## 0. Rules that frame everything

- Promote **only the current HEAD of `main`**, identified by its full 40-character SHA. No older commit, no
  abbreviation, no "latest" shortcut. (This removes the "N commits behind" option of the earlier v2 plan.)
- `release` only moves **forward** (fast-forward, `force: false`). It is never created, rewound or rewritten by
  the workflow; the first creation of `release` is a separate manual step with its own approval.
- **Default is rejection.** The verdict is `reject` until every positive condition has been asserted.
- No personal access tokens. Only the automatic `GITHUB_TOKEN`, with job-level `permissions`.
- The decision logic lives in one TypeScript module (run with `tsx`, already in the repo) and is unit-tested with
  fixtures; the workflow only calls it. No logic is duplicated in YAML.

## 1. Read job separated from the `contents: write` job

```
workflow_dispatch (inputs: sha, confirm)   concurrency: group promote-release, cancel-in-progress: false

job verify   permissions: { contents: read, actions: read }        # first pass: cheap rejection, no write power
job promote  needs: verify
             permissions: { contents: write, actions: read }       # the ONLY job that can move release
```

- `promote` does **not** trust anything `verify` computed (outputs are only used to print a summary). It recomputes
  every condition itself (section 2). `verify` exists so that a wrong SHA, a failed CI or a typo is rejected by a job
  that holds no write permission, and so the write job is short and auditable.
- `actions: read` is needed in `promote` to re-read the CI result. `contents: write` is the narrowest permission that
  can update a ref. **[D]** On GitHub Free it cannot be limited to the single branch `release`.
- Honest limit: splitting jobs reduces what the token can do while checking, but it does not stop someone who edits
  the workflow file on another branch (see section 4).

## 2. Re-validation immediately before updating `release`

`promote` runs the full check list again, in this order, and the last two steps are adjacent:

1. `github.ref == refs/heads/main` **and** `github.sha == input sha` (the workflow file that runs is the one from the
   commit being promoted; a dispatch from any other branch or from an older commit is rejected).
2. `confirm == "PROMOVER " + first 7 characters of sha`.
3. HEAD of `main` equals the input SHA (section 3).
4. CI evidence for that exact SHA (section 7).
5. `release` state: if absent → reject (creation is manual). Else `compare release...sha` must be `ahead`
   (promote) or `identical` (nothing to promote: stop **without** moving the ref and **without** triggering a deploy;
   if the build never started, use the retry of section 11). `behind` or `diverged` → reject.
6. Re-read HEAD of `main` once more; if it moved since step 3 → reject.
7. `PATCH git/refs/heads/release {sha, force: false}`; require HTTP 200 and `object.sha == sha` in the body.

**Residual window:** between steps 6 and 7 `main` could advance by a few milliseconds. The consequence is harmless:
`release` receives a commit that was HEAD of `main` and passed CI a moment earlier. A second promotion of the newer
commit is still required to move on. Two promotions cannot overlap (`concurrency`).

## 3. The SHA must be exactly the HEAD of `main`

- `GET /repos/{owner}/{repo}/git/ref/heads/main` → `object.sha` must equal the input **string** (lowercase,
  40 hex characters, validated with `^[0-9a-f]{40}$` before any request).
- No ancestry logic is needed for this rule: HEAD equality already implies "belongs to `main`".
- Why a typed SHA and not "promote whatever HEAD is": it forces the owner to look at the commit being published.

## 4. What a push with `GITHUB_TOKEN` does in GitHub and in Vercel

- **GitHub [D]:** events created with `GITHUB_TOKEN` (except `workflow_dispatch` and `repository_dispatch`) do not
  start new workflow runs. So the push to `release` starts **no** workflow, and nothing in this design waits for one.
  `ci.yml` is not meant to run on `release`: the commit was already tested as the tip of `main`.
- **Vercel [P]:** the documentation does not say whether Vercel's GitHub integration is notified of a push made with
  `GITHUB_TOKEN`. That rule is about workflow runs, not about webhooks to installed apps, but it is **not verified**.
  The rehearsal measures it: push a commit to the throwaway repository's `release` with `GITHUB_TOKEN` and see whether
  a deployment appears.
- The design must work in either outcome, so there are two **mutually exclusive** modes (section 6):
  Mode A (the push builds) or Mode B (a Deploy Hook builds). The mode is chosen by the rehearsal and never both.
- The real guard for "main must not publish to production" is the Vercel **Production Branch = `release`** setting
  (a project setting, not a file). With it, a push to `main` is only a Preview deployment, which is inert because the
  Supabase public variables are not defined for Preview.

## 5. Are `git.deploymentEnabled` and `ignoreCommand` valid in the concrete configuration?

**[D] from Vercel documentation:**
- `git.deploymentEnabled` in `vercel.json` takes branch names (or minimatch patterns) mapped to booleans; unlisted
  branches default to `true`; `false` means pushes to that branch create no deployment.
- `ignoreCommand` in `vercel.json` overrides the Ignored Build Step: exit **0** = skip the build, exit **1** =
  build. Exit codes are the opposite of the usual Unix meaning, so the script must be written and tested explicitly.
- `VERCEL_GIT_COMMIT_REF` is the branch of the commit that triggered the deployment.
- Both are read from the `vercel.json` of the **commit being built**. So a rule for `main` is read from `main`'s
  file and can be edited by whoever edits that file: it is a convenience, not a security boundary.

**Proposed concrete configuration (not applied):**
```json
{
  "crons": [{ "path": "/api/cron/expire-holds", "schedule": "0 6 * * *" }],
  "git": { "deploymentEnabled": { "main": false } }
}
```
- Purpose: stop `main` from creating Preview builds (noise and Hobby build quota), not to protect production.
- `ignoreCommand` is **not** proposed as a first choice: an empty `VERCEL_GIT_COMMIT_REF` (reported by users) would
  make a naive script skip or build the wrong thing. If it is used, it must fail closed:
  `[ "$VERCEL_GIT_COMMIT_REF" = "release" ] && exit 1 || exit 0` (build only on an explicit `release`).
- **[P]** Whether `deploymentEnabled: { "release": false }` still allows a Deploy Hook for `release` (needed by
  Mode B), and whether `ignoreCommand` applies to hook-triggered builds (one community report says it does).
- **Ordering trap:** this change can freeze production if it reaches `main` while `main` is still the Production
  Branch. The only safe order is in section 10. Do not merge it before the Production Branch is `release`.

## 6. Double deployment (Git integration + Deploy Hook)

If the push to `release` builds **and** the workflow also calls the hook, the same commit is built twice. Avoided
**by construction**, not by hoping Vercel de-duplicates:

| Mode | How the build starts | Configuration | Hook secret |
| --- | --- | --- | --- |
| A "git-push" | Vercel integration reacts to the push to `release` | `release` is not disabled | none exists |
| B "hook-only" | the workflow POSTs to a Deploy Hook created for `release` | `git.deploymentEnabled: { "release": false }` **[P: must be proven to still allow the hook]** | repo secret `VERCEL_DEPLOY_HOOK_URL` (the URL is the secret; never printed) |

- Hybrid is not allowed. The rehearsal decides A or B (section 4).
- `compare = identical` (already promoted) never calls the hook: a repeated promotion cannot double-deploy.
- In Mode B the hook is called **only after** the ref update returned 200, and a non-2xx answer is reported as
  "ref moved, deploy NOT triggered" (never as success).
- If the build did not start after a promotion, `release` already points to the right SHA: use the retry in section 11
  (no new commit, no other SHA). If neither mode works in the rehearsal, the fallback is a manual step: after the workflow
  moves `release`, the owner presses "Redeploy" in Vercel. The rest of the design is unchanged.

## 7. An API error or incomplete answer is never "CI passed"

Where CI evidence comes from: the workflow runs of `.github/workflows/ci.yml`, not from check-runs by name (anyone
could create a check run called `e2e`).

### 7.1 How to read the `path` of a workflow run
- **[D]** A workflow-run object has a `path` field. **[P]** Its exact format is not pinned down in what we read: some
  responses carry the file path alone (`.github/workflows/ci.yml`) and others append the ref
  (`.github/workflows/ci.yml@refs/heads/main`). F4 records the real format.
- Rule that works for both: split the value at the first `@`; the left part must equal `.github/workflows/ci.yml`
  **exactly** (no prefix or suffix match). If a right part exists it must equal `refs/heads/main`. Anything else is a
  rejection. A format we do not recognise therefore rejects (fail closed); it never accepts.
- Second, independent anchor: `GET actions/workflows/ci.yml` gives the workflow's numeric `id`; every candidate run must
  have `workflow_id` equal to it. A run whose path looks right but whose workflow id differs is rejected.

### 7.2 Which run is "the CI of this SHA" (retries included)
- **[D]** A re-run of a run keeps the same run `id` and `run_number` and increases `run_attempt`. Two different runs for
  one SHA exist only if the push event happened more than once. **[P]** That the `runs` list returns the latest attempt of
  each run, and that "re-run failed jobs" lists both `checks` and `e2e` in the new attempt, is confirmed in F4.
- Rule, with no "pick the highest number" shortcut:
  1. Candidates = runs with `head_sha == sha`, `event == "push"`, `head_branch == "main"`, the workflow check of 7.1,
     and `repository.full_name` equal to this repository (no forks).
  2. No candidate → reject (CI never ran, was skipped, or the commit was never pushed to `main`).
  3. Each candidate counts through its **latest attempt only** (highest `run_attempt` of that run id): a successful
     re-run supersedes an earlier failed attempt, and a later failed re-run supersedes an earlier success.
  4. **Every** candidate's latest attempt must be `completed` / `success`. If one candidate succeeded and another one
     failed, was cancelled or is still running, the answer is **reject** (ambiguous): the owner re-runs the failed one
     until it is green, and the ambiguity disappears. Conflicts are never resolved in favour of the success.
  5. For the accepted attempt, the jobs come from `actions/runs/{id}/attempts/{n}/jobs` for that same attempt number.

```
verdict = REJECT
GET actions/workflows/ci.yml                      -> workflow_id (HTTP 200, numeric id, else REJECT)
GET actions/workflows/ci.yml/runs?head_sha=<sha>&event=push&branch=main&per_page=100
   require: HTTP 200, JSON object, `workflow_runs` is an array, `total_count` <= array length (else paginate or reject)
   apply 7.1 and 7.2 (candidates, latest attempt, every candidate green)
GET actions/runs/<id>/attempts/<n>/jobs?per_page=100
   require exactly one job named "checks" and exactly one named "e2e"
   each: status == "completed" AND conclusion == "success"    # skipped / neutral / cancelled / missing -> REJECT
only now: verdict = ACCEPT for this step
```

Fail-closed mechanics (each one has a unit test with a fixture, planned for F3):
- Shell/TS strictness: `set -euo pipefail` in any shell glue; every HTTP call checks the status code **explicitly**
  (200 expected); 3xx, 4xx, 5xx, 403 from a missing permission, 429/secondary rate limit, an HTML error page, an empty
  body and invalid JSON all end in REJECT.
- A required field that is absent, `null` or of the wrong type is REJECT (no defaults, no optional chaining that
  turns "missing" into "false is fine").
- No `continue-on-error`, no `|| true`, no `if: always()` on the promotion step; the `promote` job runs only if
  `verify` succeeded **and** repeats the checks itself.
- Truncated lists (more items than returned) are paginated or rejected, never read as "the rest is fine".
- A commit message such as `[skip ci]` leaves no run, which is REJECT.
- The summary of the run prints the SHA, run id, attempt and job conclusions, so the decision is auditable.

## 8. What cannot be guaranteed on GitHub Free and Vercel Hobby

- Anyone with write access can push to `release` directly, or dispatch the workflow from another branch with an
  edited file. Mitigation: one trusted owner, no other collaborators, and the procedure. Real enforcement needs
  GitHub Pro/Team or a public repository.
- A redeploy of any earlier deployment from the Vercel dashboard or CLI ignores all of this.
- Hobby is non-commercial; Supabase Free has no automatic backups (see ADR 0026).
- **Rollback on Hobby [D]:** Vercel's instant rollback on the Hobby plan only reaches the **previous** production
  deployment (also recorded in ADR 0026; verified in the earlier read-only research, to be re-checked in F4).
  Operational consequence:
  - Rolling back once is quick (one click, no build). Rolling back **twice in a row**, or to a deployment older than the
    previous one, is not available as an instant action.
  - This workflow never promotes an older SHA, so it is no way back either. To get back to an older good state, the clean
    path is a **revert commit on `main`** → CI (`checks`, `e2e`) → promote that new HEAD. It takes as long as CI.
  - The emergency alternative is a manual redeploy of an older deployment from the Vercel dashboard. It bypasses every
    gate in this document, must be done only by the owner, written down, and followed by promoting a fixed HEAD so that
    `release` and what is live match again. Until then `release` points to a commit that is not what customers see.
  - A code rollback does not undo a database migration. Migrations stay backward compatible with the previous code
    (expand first, contract later), applied by hand before the code that needs them.

## 9. Open points that only the rehearsal (F4) can close

1. Does Vercel build a push to `release` made with `GITHUB_TOKEN`? (decides Mode A/B)
2. Does a Deploy Hook still work when `deploymentEnabled` is `false` for that branch?
3. Does `ignoreCommand` apply to hook builds, and is `VERCEL_GIT_COMMIT_REF` set there?
4. Exact responses and permissions of `workflows/ci.yml/runs`, `runs/{id}/attempts/{n}/jobs`, `git/ref` and
   `PATCH git/refs` with a `GITHUB_TOKEN` limited as in section 1 (a 403 must be rejected, and that is tested).
5. Whether the workflow file of a `workflow_dispatch` is the one at the selected ref (`github.sha` check in step 1
   relies on it).
6. Minutes available for private repositories on GitHub Free.
7. The real format of a workflow run's `path` (7.1), whether the `runs` list returns the latest attempt of each run
   and whether "re-run failed jobs" lists both required jobs (7.2).
8. Whether Vercel records its deployment in the GitHub Deployments API for a commit (needed by the retry guard, section 11).
9. What the production domains serve right after the Production Branch changes and before the first deployment on the new
   branch (section 10, step 4): the expectation is that the current deployment keeps serving.
10. That Hobby's instant rollback really stops at the previous deployment (section 8).

None of these are tested in F0/F1: the rehearsal needs a throwaway repository and project that are **not**
authorized yet.

## 10. Safe order to stop `main` publishing and make `release` the Production Branch

State today **[V]**: `vercel.json` only holds the cron; no `release` branch exists; the production deployment was built
from `main`; the Production Branch is presumed to be `main` (the alias `alojar-git-main-…` suggests it; the project
setting was not read).

Two silent failures to avoid:
- **A.** `git.deploymentEnabled: { "main": false }` reaching `main` while `main` is still the Production Branch: production
  stops deploying and nothing reports it. **[D]** (a disabled branch creates no deployment)
- **B.** Switching the Production Branch to a branch with no deployment yet: customers keep the previous deployment, but
  the project shows no production build from the new branch until the first promotion. **[P]** (item 9 above)

Order (each step is its own approval; none of it is done by this documentation):
1. The rehearsal (F4) has passed, including item 9.
2. The owner creates `release` pointing at the commit that production is serving today (read it from the production
   deployment's Git metadata, never assume). While the Production Branch is still `main`, a push to `release` only
   makes a Preview deployment, which is inert (the Supabase public variables are not defined for Preview **[V]**).
3. The owner changes the Production Branch to `release` in the Vercel project settings. Check at once that the production
   domains still serve the same deployment as before. From now on a push to `main` produces a Preview only.
4. Only now is the `vercel.json` change (`deploymentEnabled: { "main": false }`, plus whatever F4 decided for `release`)
   merged to `main`. It reaches `release` through the normal promotion. Merging it earlier is failure A.
5. First real promotion of the HEAD of `main`. Check that a new production deployment appears with that SHA, and that a
   later push to `main` creates no deployment at all.

Undo, if step 3 or 5 misbehaves: set the Production Branch back to `main` and remove `deploymentEnabled` for `main` in a
commit to `main`. Production resumes deploying on the next push to `main`. No data is involved.

## 11. Retrying a build that did not start when `release` already points to the SHA

Situation: the workflow moved `release` (200 from the ref update) but the build never started (Vercel did not react, or the
Deploy Hook answered with an error). Running the promotion again is refused by design (`identical`: nothing to promote).

Retry procedure (same workflow file, input `retry_deploy: true`, planned for F3, **not built**):
- **No ref write.** The retry job has `permissions: contents: read, actions: read` only; it cannot move `release`.
- Conditions, all re-checked from scratch:
  1. `sha` is a full 40-character SHA and `confirm` is `"REINTENTAR " + first 7 characters`.
  2. `sha` equals the current HEAD of **`release`** (it is the commit already promoted; no other SHA is possible).
  3. `sha` is in the history of `main` (`compare main...sha` is `identical` or `behind` the main HEAD, never `diverged`).
     It does **not** have to be the HEAD of `main` any more: `main` may have moved on after the failed promotion.
  4. The CI evidence of section 7 for that same SHA is still green.
  5. **Guard against a double deployment:** there is no deployment of that SHA in progress or ready. **[P]** The check
     uses the GitHub Deployments API (`deployments?sha=<sha>`) if Vercel records its deployments there (item 8); if it
     cannot be answered with certainty, the retry is refused and the owner uses the Vercel dashboard instead.
- Action (Mode B only): POST to the Deploy Hook of `release`; the build is of the current HEAD of `release`, which is
  the checked SHA. No commit is created, nothing else can be deployed.
- Mode A has no hook: the manual path is "Redeploy" of the failed or missing deployment in the Vercel dashboard (an
  owner action outside this workflow; it deploys the same commit).
- Anything uncertain (API error, release moved meanwhile, a deployment already exists) is a rejection, never a retry.
