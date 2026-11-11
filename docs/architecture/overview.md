# Architecture overview

One Next.js application (Vercel) and one Supabase project serve three areas.

| Host | Area | Internal prefix | Access |
| --- | --- | --- | --- |
| `admin.<root>` | Platform owner (Super Admin) | `/platform` | Single owner, MFA (aal2). Anything else: 404 |
| `app.<root>` | Organization panel | `/dashboard` | Signed-in member. Otherwise redirect to `/auth/login` |
| `<sub>.<root>` or customer domain | Public property site | `/sites/<domain>` | Public (Phase 5). 404 until then |
| `<root>`, `www.<root>` | Product root | none | Public |

`src/proxy.ts` resolves the area from the `Host` header (`src/lib/hosts.ts`), always rewrites to
the internal prefix and gates the two authenticated hosts before rendering. Unknown, reserved or
nested hosts get a 404. See ADR 0013.

## Layers

- **Presentation**: `src/app/{platform,dashboard,sites/[domain]}`.
- **Application**: server actions and route handlers. Order: Zod validation, `requirePermission()`, module call.
- **Domain**: `src/modules/<name>` with a public `index.ts`.
- **Data**: PostgreSQL. Critical rules live in the database (RLS, constraints, triggers, SQL functions).
- **Integrations**: `src/integrations/*` behind our own interfaces (later phases).

## Cross-cutting

- Identity and hosts: `src/config/brand.ts`. Locales and currency: `src/config/i18n.ts`, `messages/`.
- Auth context: `src/lib/auth/context.ts` (`getMemberContext`, `requirePermission`, `requirePlatformOwner`).
- Errors carry a support reference (`src/lib/errors.ts`); logs are allow-listed (`src/lib/logger.ts`).
- Supabase clients: `lib/supabase/server.ts` (user session, RLS applies) and `lib/supabase/admin.ts`
  (service role, restricted importers).
