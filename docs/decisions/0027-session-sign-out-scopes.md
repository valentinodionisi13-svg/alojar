# 0027. Sign-out scopes: local in `app.` and `cuenta.`, global in `admin.`

Status: accepted · 2026-11-18 (product owner approved these decisions for Stage A). Built in the Stage A worktree; not
merged into `main` yet.

## Context

Before Stage A, one `signOut` action served the organization panel (`app.`) and the platform area (`admin.`), and it
called Supabase `auth.signOut()` with no argument. The default scope of the installed `@supabase/auth-js` (2.119.0) is
`global`: it revokes every session of the account, on every device. That was right for the platform owner and
surprising for a host who only wanted to leave one browser.

Two other facts shape the decision. The panel session and the guest session are different cookies (ADR 0024: the panel
cookie `sb-<ref>-auth-token` is host-only, the guest cookie `sb-guest-auth` is set for the root domain), and ADR 0025
(proposed) keeps them separate even when one person has both. A sign-out in one place must therefore never end the
session of the other. Finally, a guard like the one for the service-role client (rule 11) only helps if the wrong call is hard to write by accident.

## Decision

1. **`app.` signs out locally.** `signOutPanel` (`src/modules/auth/actions.ts`) ends the session of this browser only
   (`scope: "local"`), through `endSessionHere()` (`src/lib/supabase/sign-out.ts`).
2. **`cuenta.` and the property sites sign out locally.** `signOutGuest` and the guest-door cleanup
   (`discardNonGuestSession`, used when a panel or platform account signs in through the guest door) use the same
   helper on the guest client. They revoke only the session that client holds.
3. **`admin.` keeps the global sign-out it always had.** `signOutPlatform` (`src/modules/platform/actions.ts`) calls
   `endAllSessions()` (`src/lib/supabase/sign-out-global.ts`, `scope: "global"`). Behavior is unchanged: same client,
   same redirect to `/auth/login`. Nothing about MFA or the platform gates changed.
4. **Panel and guest sessions stay separate.** Each action only receives its own client, so ending one never reads or
   writes the other cookie. Cookie names, domains and attributes are unchanged (`src/lib/supabase/cookies.ts`).
5. **A local sign-out does not revoke the account's sessions on other devices.** This is deliberate and it has a cost:
   a host who loses a phone cannot cut that session from the panel. A "sign out everywhere" button for `app.` is NOT
   part of this decision and is not built. If wanted, it needs its own request and ADR.
6. **A panel account with no organization is not an error page.** The panel layout tells apart "nobody signed in"
   (redirect to sign-in), "signed in, no organization" (a screen that offers to switch account) and "the lookup failed"
   (a retry screen). `isSessionGone()` (`src/lib/auth/session-errors.ts`) treats only errors that name the session as
   missing, expired or rejected as signed out; unknown errors and temporary ones are "could not tell".

## ESLint policy that protects these flows

Configured in `eslint.config.mjs`, tested against the real configuration in `src/lib/supabase/sign-out-lint.test.ts`.

| Name | May be used in | Rejected in |
| --- | --- | --- |
| `.signOut` (direct call) | `sign-out.ts` and `sign-out-global.ts` only | everywhere else in `src/`, `e2e/` and `scripts/` (files named `*.test.ts(x)` are exempt) |
| `endSessionHere` | `src/modules/auth/**`, `src/modules/guest-accounts/**` | all other code |
| `endAllSessions` (and the path `sign-out-global`) | `src/modules/platform/**` | all other code |
| `signOutPlatform` | `src/modules/platform/**`, `src/app/platform/**` | all other code |
| `signOutPanel`, `signOutGuest` | panel, guest panel and property sites | `src/app/platform/**` and `src/modules/platform/**` |

The rules look at names, not at paths, so they apply to alias imports (`@/modules/...`), relative imports, renamed
imports, namespace access, re-exports, destructuring and `import()`. Since 2026-11-18 they also treat static literal keys
like identifiers: `ns["name"]`, ``ns[`name`]``, `ns?.["name"]`, `{ ["name"]: x }`, `{ "name": x }` and
`import { "name" as x }`. The previous rules for `service_role` imports and for module boundaries (`@/modules/*/*`) are
unchanged.

### Limits of this protection

This is a guard against honest mistakes, not a security boundary. It does NOT catch:

- Names built at run time: `"sign" + "Out"`, a variable used as the key, `Reflect.get(auth, "signOut")`.
- An alias of `.auth` indexed with a computed key.
- A manual HTTP call to the Auth `/logout` endpoint.
- Code outside `src/`, `e2e/` and `scripts/`, and any file named `*.test.ts(x)` (exempt on purpose).
- `export * from` through a file that is itself allowed to use the name. Consumers that import the name are still
  caught, but one that imports a renamed alias from such a file is not.
- Module boundaries written as relative imports between modules (`../other-module/x`) bypass the existing
  `@/modules/*/*` rule. The name-based rules above still apply to the sign-out names, but not to any other name.
  Closing this needs a new lint dependency and is out of scope.

`sign-out-lint.test.ts` has a test that lists the first group of limits as "not rejected" on purpose, so they cannot be
forgotten or silently promised. If a limit is ever closed, that test fails and must be updated together with this ADR.
The real controls remain code review and the unit and session tests.

## What the tests prove, and what they cannot

Proven locally: which scope each action asks for, which client and cookie each one touches, how the cookie removal is
written (`sessions.test.ts`, real Supabase clients against a fake Auth server on `127.0.0.1`), how `getUser()` errors
are classified (`session-errors.test.ts`), and the lint rules above. Not provable without a real Supabase project: how
the real service revokes sessions for each scope, which codes and statuses it returns for a dead session, the
refresh-token reuse window, and cookie removal across `cuenta.` and a property site in a browser. Those need the
staging checks listed in `docs/security/checklist.md` before this is considered done (rule 23).

## Pending, independent task (not a Stage A regression)

**Temporary Auth errors can still read as "signed out" outside the panel layout.** `src/proxy.ts` (the `app.` gate, the
`admin.` gate and `guestSession()`), `getGuest()` (`src/modules/guest-accounts/session.ts`) and
`requirePlatformOwner()` (`src/lib/auth/context.ts`) read `getUser()` and ignore its error. During an Auth outage the
person is redirected to `/auth/login` (`app.`, `cuenta.`), gets a 404 (`admin.`), or is treated as not a guest. Session
cookies are not deleted by a network error, so the person returns once Auth recovers. This behavior is older than Stage
A and Stage A did not change it. It is recorded in `docs/roadmap/phases.md` as its own task and needs its own approval.
The fix would reuse `isSessionGone()` and decide, per place, between "send to sign-in" and "show a retry screen".

## Consequences

- Hosts and guests leave one browser without touching the others. The platform owner still ends everything.
- Any new sign-out code has to go through one of two helpers, and the lint says so at the first mistake.
- A lost device is not cut from `app.`. Documented above; revisit if it matters to customers.
- Nothing here changes migrations, cookies, domains, MFA or permissions.
