# Roadmap and status

Full analysis and acceptance criteria: Phase 0 document (owner's review doc, in Spanish).
Phases: 0 architecture · 1 SaaS core · 2 accommodations · 3 booking engine · 4 payments ·
5 public sites · 6 dashboard and operations · 7 automations.

## Phase 1 — SaaS core (approved 2026-11-11, in progress)

| Item | Status |
| --- | --- |
| Schema, RLS, grants, helper functions, triggers | Done, tested on PostgreSQL 16 |
| Permission catalog, system roles, three plans (provisional limits) | Done |
| Platform owner model (single row, MFA, step-up) | Done in database and proxy |
| Invitations (hashed token, email-bound) | Done in database |
| Audit log | Done |
| Database tests (isolation, permissions, escalation, limits, audit) | Done: `npm run test:db` |
| App skeleton: brand config, i18n, Supabase clients, auth context, host proxy, logger, errors | Done |
| Migrations applied to the Supabase dev project (`alojar-dev`, PostgreSQL 17) | Done 2026-11-11: structure fingerprint identical to the repo, smoke test passed on real Supabase Auth, security advisor clean except 7 intentional notices (RPC functions that re-check authorization) |
| Auth screens: sign-in, MFA enrollment/challenge, invitation acceptance | Built (smoke-tested on routing); end-to-end test on staging pending |
| Super Admin screens: organizations, plans, subscriptions, audit | Built: organizations (create, plan, status with MFA step-up, owner invitation, usage), plans (read-only), audit (last 100). Editing plan prices and limits from the UI is not built |
| Super Admin dashboard (ADR 0022, proposed) | Built: summary home (money, payment status, usage, organizations to review), organization list with payment status and usage, per-organization card (usage against limits, payments, manual payment entry, private notes). Plan prices loaded (monthly 50.000 / 70.000 / 150.000 ARS). Alerts and extra actions (price editor, limit warnings) not built |
| Visual design (liquid glass, ADR 0014) | Applied to every Phase 1 screen, CI green |
| Organization panel: users, roles, property access, properties, settings | Done: shell, properties, users (invite, role, disable, per-property access), settings. Roles are the 4 fixed system roles (custom roles editor deferred by the product owner) |
| End-to-end tests (Playwright) and staging deployment on Vercel | Playwright suite written (`e2e/`, run with `npm run test:e2e`, data in `supabase/e2e/`); runs in CI (17 tests, green) against an ephemeral local Supabase stack. Staging with `app.`/`admin.` hosts waits for a domain |

Phase 1 is closed only when every acceptance criterion is demonstrated on staging.

## Phase 2 — Accommodations (approved 2026-11-11, in progress)

Scope chosen by the product owner: unit types (individual or pooled quota), units, per-night rates by unit type
with seasons, manual blocks, week calendar. Photos per type are next (Storage). Prices per number of guests are out.

| Item | Status |
| --- | --- |
| Database: unit types, units, rates, occupancy, availability functions (migration 7, ADR 0015) | Done, 65 SQL checks, applied to `alojar-dev`, advisor shows only the 4 intentional new notices |
| Panel: accommodations list, create, detail (data, units or quota, rates, seasons) | Built |
| Panel: week calendar with blocks and pooled free-room counts | Built |
| End-to-end story for Phase 2 | Written (`e2e/organization.z-accommodations.spec.ts`), runs in CI |
| Photos per unit type (Supabase Storage, per-organization folders, plan storage limit) | Not started |

## Phase 3 — Booking engine (approved 2026-11-11, in progress)

Scope chosen by the product owner: guest name, phone and optional email; states confirmed, checked in, checked out
and cancelled; price as the sum of each night with an optional manual total; cancelling frees the dates and keeps the
record. Bookings are created from the panel; the public site for guests is Phase 5, payments Phase 4.

| Item | Status |
| --- | --- |
| Database: guests, bookings, booking_nights, quote/create/status/cancel functions (migration 8, ADR 0016) | Done, 87 SQL checks |
| Panel: bookings list (by state, arrivals and departures today), new booking with price, booking detail with check-in, check-out and cancel | Built |
| Calendar bars show the guest and open the booking | Built |
| End-to-end story for Phase 3 | Written (`e2e/organization.z-bookings.spec.ts`), runs in CI (green) |
| Applied to `alojar-dev` and verified | Done; advisor shows only the 4 intentional new notices (`quote_stay`, `create_booking`, `set_booking_status`, `cancel_booking`) |

## Phase 4 — Payments (approved 2026-11-11, in progress)

Scope chosen by the product owner: manual recording first; each client connects its own Mercado Pago later;
deposit as a percentage set per property. Decisions in ADR 0017.

| Item | Status |
| --- | --- |
| Database: payments (immutable, reversals), deposit percentage (migration 9) | Done, 41 SQL checks |
| Panel: payments section in the booking (paid, balance, deposit, record, reverse); deposit field per property | Built |
| End-to-end: deposit, partial payment, overpayment refused, reversal | Written, runs in CI (green) |
| Mercado Pago: connect account, payment link, signed webhooks | Built and tested with simulated responses (ADR 0018); migration 10 applied to alojar-dev 2026-11-12. Real end-to-end test pending: needs an https domain; signature and OAuth response details unverified |
| Applied to `alojar-dev` | Done; advisor shows only the 2 intentional new notices (`record_payment`, `reverse_payment`) |

## Phase 5 — Public sites (approved 2026-11-12, in progress)

Scope chosen by the product owner: direct booking, one site per property, platform subdomain first, closed templates,
payment by Mercado Pago or by transfer (alias + WhatsApp) chosen per organization. Decisions in ADR 0019 (accepted).

| Item | Status |
| --- | --- |
| Six template designs in the design canvas (Cabañas, Costa, Urbano, Hostel, Departamentos, Hotel boutique), customization panel, payment screen | Done, chosen by the owner |
| ADR 0019 | Accepted 2026-11-12 |
| Database: sites, held bookings, public functions, payment settings (migration 11) | Done, 99 SQL checks; applied to alojar-dev 2026-11-12, advisor shows only the intentional new notices |
| Guest Mercado Pago checkout (service-role path without a signed-in user) | Built (ADR 0020, migration 12, 41 SQL checks); the real end-to-end test needs the https domain and the Vercel variables |
| Panel: site editor (template, address, style, texts, contact, sections, publish), payment settings (ways to pay, alias, WhatsApp, deposit or full, hold hours), pending bookings tab and transfer confirmation | Built, unit tests; no logo upload yet (needs file storage, Phase 2 photos) |
| Public site page for a subdomain: 6 templates, color and typography, availability search with price per stay, sections, contact, FAQ from the payment settings | Built; placeholder drawings instead of photos until photo upload exists; custom domains not served yet |
| Guest booking page (`/reservar`): summary, details, Mercado Pago or transfer, alias and WhatsApp message with the receipt | Built |
| Booking-received email to the guest (Resend REST, no key = no email; sent when the booking is created, with code, dates, amount due and deadline) | Built; the "payment received" email is sent after the Mercado Pago webhook records a new payment (once per payment, guest email optional; a failing email never fails the webhook) |
| Expiry job: `/api/cron/expire-holds` (Vercel Cron daily, `CRON_SECRET`) calling `expire_held_bookings`; expired holds are also released lazily on every availability check | Built |
| Booking lookup by code (`/consultar`, code + last 4 phone digits, `site_booking_lookup`, 7 SQL checks; applied to alojar-dev) | Built |
| Logo, cover, gallery and per-accommodation photos (ADR 0021; editor section "Fotos y logo", bucket `site-media`, quota from plan `storage_mb`) | Built; photos can be reordered (arrows, first one is the main photo); orphan cleanup pending |
| Per-IP rate limit at the edge (limits guessing of the lookup and holds) | Not started, infra rule in Vercel |

Also built outside the original list, agreed with the product owner (2026-11-13): "Pino y naranja" visual redesign with light/dark theme
(ADR 0014 amendment), first-steps guide, today summary, compact week calendar and upcoming arrivals/departures on the
dashboard home, and a month view (default) in the calendar.

## Requirements noted for later phases

- **Booking confirmation email** (product owner, 2026-11-11): when a guest completes a booking they receive an
  email confirmation, like an airline ticket (booking code, dates, property, amount paid, how to arrive).
  Belongs with the booking engine and payments phases, sent through Resend (already in the stack plan);
  sender address from `src/config/brand.ts`, text in `messages/<locale>.json`, no personal or financial data
  in logs. Not started: needs approval of the phase first.
- **Guest accounts, guest panel and verified reviews** (product owner, 2026-11-16): global guest account created at
  booking, small guest panel, public reviews only from real stays, owner replies, later owner rating of guests.
  ADR 0024 accepted. Stage 1 (accounts, mandatory at booking, guest panel at `cuenta.<domain>`) built locally, 45 SQL
  checks; waiting for the Supabase email setup and the production check. Stages 2 and 3 not started.
- **Currency**: Argentine pesos (ARS) only for now.

## Independent tasks (outside the phases)

| Task | Status |
| --- | --- |
| **Temporary Auth errors read as "signed out" outside the panel layout.** `src/proxy.ts` (`app.` gate, `admin.` gate, `guestSession()`), `getGuest()` and `requirePlatformOwner()` ignore the error of `getUser()`, so an Auth outage redirects to sign-in (`app.`, `cuenta.`) or answers 404 (`admin.`). Found in the Stage A final audit (finding M1). It predates Stage A and Stage A did not change it. The fix would reuse `isSessionGone()` and needs its own approval | Not started. See ADR 0027 |
| "Sign out on all devices" for `app.` (a local sign-out does not revoke other devices, ADR 0027) | Not requested; needs its own ADR if wanted |
