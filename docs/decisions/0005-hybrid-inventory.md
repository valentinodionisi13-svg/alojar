# 0005. Hybrid inventory on one engine

Status: accepted · 2026-11-11

## Decision

Each unit type is 'individual' or 'pooled'. A pooled quota of N is materialized as N slot rows in units, so both modes share unit_occupancy and its constraint. A stay never spans two slots unless the property enables allow_split_stays (off by default): nightly quota and a continuous slot are two separate checks. Supersedes the first draft, where every unit was physical.

## Consequences

No per-night counters and no second availability mechanism. Slot allocation may reshuffle future, not-yet-checked-in bookings between equivalent slots; if no continuous slot can be found the booking is rejected.
