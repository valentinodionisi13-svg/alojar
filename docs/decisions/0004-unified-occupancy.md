# 0004. Unified occupancy with an exclusion constraint

Status: accepted · 2026-11-11

## Decision

Bookings, holds, manual blocks and maintenance live in one table, unit_occupancy, protected by EXCLUDE USING gist (unit_id WITH =, stay WITH &&) WHERE active. Only SQL functions of the availability module write to it. Phase 2/3.

## Consequences

Overbooking is impossible at the database level regardless of application bugs or concurrency.
