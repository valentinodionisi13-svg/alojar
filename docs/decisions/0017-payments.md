# 0017. Guest payments: manual first, immutable entries, reversals

Status: accepted · 2026-11-11 (product owner chose manual recording first, each client connecting its own Mercado Pago, and a configurable deposit percentage)

## Decision

- **Scope of this part of Phase 4**: payments recorded by hand (cash, transfer, card, other) against a booking.
  Mercado Pago comes next and must be validated before it is built.
- **Entries are immutable** (rule 9). `payments` rows are only inserted, by `record_payment` and `reverse_payment`.
  A trigger refuses any update or delete, even for the database owner. A mistake or refund is a `reversal` row
  that points at the original (`reverses_payment_id`); each payment can be reversed once, a reversal cannot be reversed.
- **Amounts are always positive**; the kind decides the sign. The amount a booking has received is payments minus reversals.
- **Guards**: a payment cannot exceed the open balance, cannot be added to a cancelled booking, and needs `payments.record`.
  Reversing needs `payments.refund` (owner and administrator; not the receptionist). Suspended organizations are read-only.
- **Deposit**: `properties.deposit_percent` (default 30). It is a guide shown on the booking ("deposit covered"), not a block:
  nothing in the engine refuses a booking without a deposit.
- **Cancelling a booking never moves money.** If the guest paid, the booking shows a warning and each payment is
  reversed by hand, which leaves the record.
- **Separation**: nothing is shared with SaaS billing (`subscription_payments`), rule 8.
- **Audit and logs**: the audit trigger redacts `amount_minor` and `reference` (free text). Amounts never go to application logs.
- **Mercado Pago (decided for the next part)**: each organization connects its own account by authorization, so the money
  goes straight to the client. Webhooks follow rule 10: verify signature, idempotency by event id, re-fetch from the provider.

## Consequences

- Balance and deposit state are computed when the booking is shown; there is no stored "paid" flag that can drift.
- Currency of a payment is the booking's currency; there is no conversion.
- Receipts and the guest-facing payment link are not built yet.
