# 0001. Modular monolith in a single Next.js app

Status: accepted · 2026-11-11

## Decision

One Next.js app on Vercel and one Supabase project serve the platform panel, the organization panel and every public site. Code is split into domain modules under src/modules, each exposing only its index.ts.

## Consequences

No microservices until a concrete technical reason exists. A module can be extracted later because nothing imports its internals.
