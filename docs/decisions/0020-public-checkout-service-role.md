# 0020. Public checkout may use the service role in one file

Status: accepted · 2026-11-12 (approved by the product owner)

## Context

A guest pays a held booking with Mercado Pago without an account. Creating the order needs the organization's
encrypted access token (ADR 0018), and there is no signed-in user to read it. Rule 11 allows the service-role client
only in platform, webhooks and jobs.

## Decision

- A fourth allowed use: **public checkout**, limited to one file, `src/modules/sites/checkout-server.ts`
  (its steps live in `checkout.ts`, which imports no client with secrets so it can be tested).
  ESLint allows the `lib/supabase/admin.ts` import there and nowhere else new.
- That file does exactly this and nothing else: given a booking id returned by `site_create_booking`, call a
  service-role-only function that returns the encrypted token and the amount for a booking that is
  `pending_payment`, `pay_method = 'mercadopago'` and not expired; decrypt it, create the order (ADR 0018),
  save the link with the existing attach function.
- The amount comes from the booking, never from the browser. The organization comes from the booking.
- The token never leaves the server and never reaches logs (rule 21).
- Rate limited at the edge per IP, on top of the two-holds-per-phone limit in the database.

## Consequences

- One new service-role-only SQL function (next migration) and one new file under the lint exception.
- Confirmation still happens only in the signed, idempotent webhook (ADR 0018).

## Built (2026-11-12)

- Migration 12: `checkout_prepare`, `checkout_attach`, `checkout_discard`, `checkout_release`, `checkout_rotate_tokens`, all service-role only.
- `record_provider_payment` now also confirms a booking that is still held. A payment that arrives after the hold was
  released stays recorded and the booking stays cancelled: the owner refunds it in Mercado Pago.
- The order lives 30 minutes, like the hold.
- Pending, outside the code: the per-IP rate limit at the edge is a Vercel firewall rule that the owner creates once the
  production project exists (see `docs/security/checklist.md`).
