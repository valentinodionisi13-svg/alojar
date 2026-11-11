# 0006. Money as integers in minor units with a currency code

Status: accepted · 2026-11-11

## Decision

Amounts are bigint minor units plus char(3) currency. ARS first. Never floats.

## Consequences

Exact arithmetic and a path to other currencies.
