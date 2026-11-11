# 0003. A panel user belongs to exactly one organization

Status: accepted · 2026-11-11

## Decision

memberships.user_id is unique. Someone working for two customers uses two accounts.

## Consequences

Simpler authorization and no organization switcher. Guest accounts are a different identity (ADR 0010).
