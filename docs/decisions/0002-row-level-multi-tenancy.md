# 0002. Row-level multi-tenancy with RLS and composite keys

Status: accepted · 2026-11-11

## Decision

Shared database, shared schema. Every business table carries organization_id, has RLS enabled and a leak test. Cross-table references use composite foreign keys (organization_id, id). The organization is derived from the session or the host, never from client input.

## Consequences

A schema or database per tenant was rejected: migrations, backups and cost grow per customer with no benefit at this scale.
