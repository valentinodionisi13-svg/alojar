# 0011. Plans, limits and prices are data

Status: accepted · 2026-11-11

## Decision

plans and plan_features hold price, limits and feature flags, editable by the platform owner. Limits are enforced by database triggers reading that data. Starter, Professional and Business are seeded with provisional values.

## Consequences

Changing a plan needs no deploy. Lowering a limit never deletes data; it only blocks new creation.
