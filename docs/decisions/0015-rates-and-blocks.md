# 0015. Rates as base + seasons; blocks through functions

Status: accepted · 2026-11-11 (product owner chose per-night price per unit type, seasons, and manual blocks in Phase 2)

## Decision

- Prices live in one table, `rates`: one base row per unit type (`period` is null) and optional seasons
  (`period` is a `daterange [from, to)`). Seasons of the same type never overlap (exclusion constraint).
  A season overrides the base price on its dates. Currency comes from the property; amounts are integer minor units.
- Price resolution for a stay (season on each night, else base) is part of the booking engine (Phase 3).
- Manual blocks are rows of `unit_occupancy` with `kind = 'block'`. Members cannot write that table;
  `create_availability_block`, `create_pooled_block` and `release_availability_block` are the only writers.
  Releasing a block marks it inactive (history stays), so the dates become free again.
- Pooled types: the quota is a number of slot rows (`units.is_slot`). Slots are created or archived only by
  `set_pooled_quota`; the quota cannot drop below slots that have active or future occupancy.
- The kind of a unit type (`individual` / `pooled`) never changes after creation.
- Slots count toward the plan limit `max_units`, like any unit.

## Consequences

- Overlapping blocks, bookings and holds are impossible at the database level (rule 4).
- Seasons are plain date ranges: no recurrence by year yet. Each year's seasons are loaded again.
- Occupancy `booking` and `hold` kinds exist in the schema but nothing writes them until Phase 3.
