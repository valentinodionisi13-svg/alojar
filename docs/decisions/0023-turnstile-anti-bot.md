# 0023. Anti-bot check on the public forms (Cloudflare Turnstile)

Status: accepted · 2026-11-14 (approved by the product owner; the service is free)

## Context

The guest booking and booking lookup forms are public and need no account. The lookup takes a booking code and the
last four phone digits, so a bot could try combinations; the booking form can be flooded to hold dates. The database
already limits holds, and an edge rate limit per IP is planned in Vercel. A bot check adds one more layer.

## Decision

- Both public forms show a Cloudflare Turnstile widget (managed mode). The server verifies the token with Cloudflare
  (`src/lib/turnstile.ts`) before any database call.
- It is off while `TURNSTILE_SECRET_KEY` is empty, so the forms keep working until the keys exist. When it is on, a
  missing or rejected token, or Cloudflare being unreachable, blocks the request (it fails closed).
- No npm dependency: the widget loads Cloudflare's script, and verification is one `fetch`.
- The panel (`app`, `admin`) is not covered: those users sign in and have MFA.

## Consequences

- Guests may see a short check before booking; a script cannot guess codes or hold dates in bulk.
- A new third party (Cloudflare) receives the guest's IP address and browser signals to run the check; the privacy
  policy must mention it.
- If Cloudflare is down, public bookings fail until it returns.
- A Content-Security-Policy added later must allow `https://challenges.cloudflare.com`.
