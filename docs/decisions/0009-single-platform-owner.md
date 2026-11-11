# 0009. A single platform owner

Status: accepted · 2026-11-11

## Decision

Exactly one account can reach the platform (Super Admin) area. platform_owner is a single-row table keyed by user id, written once by scripts/bootstrap-owner.ts. Every request is checked on the server and in the database, and requires an MFA-verified session (aal2); critical operations require an MFA verification from the last 10 minutes. The owner cannot hold a membership and organization roles never grant platform access. No delegation, no impersonation.

## Consequences

Single point of failure: two MFA devices, offline recovery codes and a written break-glass procedure are required. Support works from reference codes, diagnostics and customer-generated reports, never by entering a customer's panel.
