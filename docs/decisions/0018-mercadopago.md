# 0018. Mercado Pago: per-organization connection, payment links, signed webhooks

Status: accepted (building approved by the product owner; unverified items below stay open) · 2026-11-12 (product owner chose: each client connects its own account; tokens encrypted by the app with a key held in Vercel; Orders API with Checkout Pro)

## Decision

- **Connection**: each organization authorizes the application through OAuth, so guest money goes straight to the client.
  Only the owner role holds `payment_accounts.manage` (administrators cannot connect or disconnect).
- **Tokens**: encrypted by the application (AES-256-GCM) with `PAYMENT_TOKEN_KEY` (Vercel env var) before reaching the database.
  `payment_accounts` token columns have no `select` grant for signed-in users; they are read through
  `get_payment_account_secrets()` by people who may charge. The database never holds the key.
- **Payment links**: the Orders API (Checkout Pro): `POST /v1/orders` with `type: online`, `processing_mode: manual`, `items`, `expiration_time`;
  the answer's `checkout_url` is the link (per the create-order page, 2026-11-12). The link id is the order's `external_reference` and idempotency key.
  `prepare_payment_link` validates (permission, balance, booking not cancelled) before anything is sent to Mercado Pago.
- **Webhooks** (rule 10): verify the signature, idempotency by event id (`webhook_events`), re-fetch the order with the
  seller token, and trust only the re-fetched data. A payment is recorded only for `processed` + `accredited`;
  `refunded` records a reversal. Provider functions are callable by `service_role` only.
- **Real money wins**: a payment that arrives for a cancelled or already-settled booking is still recorded (it happened).
  The amount must equal the link's amount, else it is refused and logged without personal or financial data.
- **No manual reversal of Mercado Pago payments**: it would not move money. Refunds are made in Mercado Pago and
  arrive by webhook.
- `webhook_events` has no `organization_id`: it is infrastructure with no tenant data, RLS on, no policies.
- No new dependency: `fetch` and `node:crypto`.

## Not yet verified against Mercado Pago (flagged on purpose)

The documentation read on 2026-11-12 does not confirm these; each sits behind a small adapter and a mocked test,
and must be proven with the test account once an https domain exists:

1. **Signature**: the header is `x-signature: ts=...,v1=...`, but the hash function, the manifest and the lowercase rule were
   not stated. Working assumption: HMAC-SHA256 hex over `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`.
2. **OAuth token response** fields and the refresh request parameters (assumed `access_token`, `refresh_token`,
   `expires_in`, `user_id`, `live_mode`; refresh with `grant_type=refresh_token`).
3. Return/back URLs: the create-order page does not document them, so orders are created without them and the guest stays on
   Mercado Pago's confirmation page. The GET order response shape (`transactions.payments[].id`, `total_amount`) is assumed.

## Consequences

- Real end-to-end testing waits for a public https domain (redirect URL and webhook URL).
- Until the assumptions are proven, the webhook rejects anything whose signature does not match our assumption (safe failure).
