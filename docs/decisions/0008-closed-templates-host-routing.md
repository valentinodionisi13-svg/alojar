# 0008. Closed templates and host-based routing for public sites

Status: accepted · 2026-11-11

## Decision

Every property site is served by the same deployment. The proxy resolves the Host header to a property. Customers customize templates through data only; no arbitrary code.

## Consequences

New templates do not touch the booking engine. See ADR 0013 for the routing layout.
