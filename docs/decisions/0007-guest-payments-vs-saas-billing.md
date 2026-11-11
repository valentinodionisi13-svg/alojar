# 0007. Guest payments are separate from SaaS billing

Status: accepted · 2026-11-11

## Decision

Guests pay each organization directly through that organization's own Mercado Pago account (OAuth). SaaS subscriptions are a different module, tables and credentials (billing). Subscriptions are managed manually at first. No per-booking commission.

## Consequences

The platform never holds customer funds. The two circuits cannot be mixed by construction.
