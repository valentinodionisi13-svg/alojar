# 0013. Each area lives under a real path prefix, reachable only through its host

Status: accepted · 2026-11-11

## Decision

The proxy rewrites admin.<root> to /platform, app.<root> to /dashboard and any site host to /sites/<domain>. Requests are always rewritten, so one host can never reach another area by path, and the prefixes are blocked on the root domain. Access gates for the two authenticated hosts run in the proxy, before rendering, so a refusal is a real 404 or redirect; pages and RLS check again.

## Consequences

Replaces the route-group layout sketched in Phase 0: with Cache Components a gate inside a page streams a 200 shell before it can answer 404.
