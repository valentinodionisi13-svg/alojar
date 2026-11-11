# 0010. Guests book without an account

Status: accepted · 2026-11-11

## Decision

Guests complete bookings as guests and get a private link (hashed, expiring token). Within an organization a guest is identified by normalized email. An optional guest account can later claim bookings made with the same verified email. Guest identity lives apart from panel users. Phase 3 (model) and later (accounts).

## Consequences

No sign-up friction. Guest records are never shared across organizations.
