# 0022. Platform dashboard, manual billing records and private notes

Status: accepted · 2026-11-14 (approved by the product owner)

## Context

The platform owner needs to see how the business is going (active organizations, who is up to date, usage against
plan limits) without ever entering a customer's panel (ADR 0009). Customers pay the owner outside the platform
(transfer, cash), so payments are recorded by hand.

## Decision

- Dashboard data comes only from `security definer` functions that call `require_platform_owner()` first and return
  counters, plan data and billing dates: `platform_dashboard()`, `platform_organizations_overview()`,
  `platform_organization_payments()`. No guest, booking or tenant content leaves them.
- Billing state is derived, never stored: `private.payment_state()` turns organization status, subscription status
  and `current_period_end` into paid, overdue, unpaid, trial or inactive.
- A monthly payment is recorded with `platform_record_payment()` (requires a recent MFA check). It inserts one row in
  `subscription_payments` (insert-only, never edited) and moves the paid-until date one month; paying ahead extends the
  current period, paying late starts a new one.
- The owner's private notes live in their own table, `platform_organization_notes`, readable and writable only by the
  platform owner. They are not stored in `subscriptions.notes`, because organization owners can read their own
  subscription row (`billing.view`).
- Setup fees and discounts are agreed and charged outside the platform and are not stored (notes can mention them).

## Consequences

- Payments carry no free-text note: the customer's owner can read their own payment rows, so nothing private is written there.
- A mistaken payment is corrected with a reversing entry (`platform_reverse_payment`, `subscription_payments.reverses_id`),
  never edited or deleted (rule 9). The original stays in the history marked as reversed, the paid-until date moves one month
  back, and with no valid payment left the organization shows as unpaid. A reversal cannot itself be reversed: record the payment again.
- Recording a payment and saving private notes need a code entered in the last 30 minutes (`private.require_fresh_mfa`): one code
  covers a working session. Reversing a payment needs a code entered in the last minute (`private.require_strict_mfa`), so the owner
  is asked every time, because it changes the money history. Notes are written only through `platform_save_notes`; direct writes to
  the table are revoked.
- Money counters (collected last 30 days, last payment date) ignore reversed payments and reversal rows.
- Currency totals on the dashboard add only ARS plans and payments.
