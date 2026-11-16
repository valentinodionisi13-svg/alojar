# 0024. Guest accounts, guest panel and verified reviews

Status: accepted · 2026-11-16 (product owner). Stage 1 is built locally; stages 2 and 3 are not started.

## Context

Rule 14 says guests book without an account. The product owner wants the opposite for new bookings: one Lagunear
account per guest, valid for every property on the platform, created while booking, with a small panel to see their
bookings, and public reviews written only by people who really stayed. The booking code stays as the identifier for
claims and support. This changes rule 14, so it needs an ADR and approval before any code.

## Decision

**Guest account**
- One account per person, global: it is not tied to any organization. The login lives at one address of its own, so
  the guest signs in once for every property and the guest session stays apart from the owner panel and the
  platform panel. Sign-up happens inside the booking form
  (name, last name, email, phone, password). The email is verified with a code entered in the same page, so the
  guest does not leave the booking. Booking a stay requires a verified, signed-in account.
- Identity lives apart from panel users: new table `guest_accounts` (id = Supabase Auth user id, names, phone). No
  memberships, no roles. A guest account never gives access to `app` or `admin`, and the platform owner never holds
  one. Rule 14 is rewritten to match once this ADR is accepted.
- `guests` (per organization, already exists) gets a nullable `guest_account_id`. Each owner still sees only the
  `guests` and bookings of their own organization (rule 1). Nobody sees a guest's activity in other properties.
- Passwords are handled only by Supabase Auth. Login, sign-up and password reset use the Turnstile check (ADR 0023).
- Bookings made before this change keep working with code + last 4 phone digits. Review whether to retire that
  lookup after the first months.

**Guest panel** (host `cuenta.<domain>`, one session for every property; the name comes from `src/config/brand.ts`)
- My bookings (list and detail: code, property, dates, guests, total, paid, status, how to arrive), My data (name,
  phone, email with re-verification, password), My reviews, Help, Log out. Small and simple on purpose.
- Help starts as a WhatsApp link that carries the booking code. In-app chat or a bot is a later, separate decision.
- The booking code is searchable in the owner panel and in the platform panel.

**Reviews**
- Table `reviews` with `organization_id`, `property_id`, `booking_id` (unique: one review per stay),
  `guest_account_id`, `rating` 1 to 5, `comment`, owner reply fields. RLS and a leak test (rule 1).
- Only the guest of a booking that was paid and whose stay has ended can review, through a server action that checks
  this (Zod, then permission, then logic). The guest can review up to 30 days after check-out (confirmed).
- Automatic filter before publishing: the server rejects a review with insults, links, phone numbers or emails and
  asks the guest to rewrite it. It uses a Spanish word list (Rioplatense slang included) that ignores accents, case,
  repeated letters and look-alike symbols. It never blocks criticism: a polite negative review always goes through.
  The platform owner can still retire a review that slips through (see below). An AI moderation service is a later
  option and needs its own approval, because it sends the text to a third party.
- Reviews cannot be edited or deleted by anyone: no update or delete policies, and a trigger blocks changes. The
  owner can write one reply per review, also immutable. Only the platform owner can retire a review that breaks the
  rules (insults, personal data), always with a recorded reason (to confirm: how it shows publicly).
- Public: each property's own site shows the average, the count and the reviews (first name, month, comment, reply).
  They are exposed by an `anon` function scoped by subdomain, like the other public data. Reviews are never shown on
  another property's site. The average is shown from 3 reviews; before that the site shows "Alojamiento nuevo".
- No imported or manually loaded reviews.

**Owner rating of guests (stage 3)**
Private (product owner, 2026-11-16): only the owner who writes it and the platform owner can see it. Other owners
never see it, in the panel or on any public site. Not part of stages 1 and 2.

## Decisions taken while building stage 1 (2026-11-16)

- **Session scope.** The guest session has its own cookie (`sb-guest-auth`), set for the whole root domain, so one
  sign-in works on the guest panel and on every property site (all of them are `<name>.<domain>`). The panel and
  platform cookies stay host-only, and each side ignores the other's cookie. Consequence: the guest cookie travels to
  `app` and `admin` too, where it is never read. Customer-owned domains are not served yet; when they are, the guest
  will sign in again on each of them.
- **Where sign-up happens.** The same forms (create account, sign in, email code, reset password) appear on the guest
  panel and inside the booking page of a property site, each with that place's own look.
- **Email verification** uses the code that Supabase Auth emails (`signUp`, `verifyOtp`). It needs two settings in the
  Supabase dashboard, done by hand: the "Confirm signup" and "Reset password" email templates must show the code
  (`{{ .Token }}`), and sending should go through our own SMTP (Resend), because the built-in sender allows only a few
  emails per hour.
- **One role per email.** `create_guest_account()` refuses a user who is the platform owner or has a membership, and
  signing in or resetting a password through the guest door closes the session of such an account.
- **Booking.** `account_create_booking` replaces the anonymous `site_create_booking`, which no longer can be called from
  outside. Name, phone and email come from the account. Each booking still creates its own `guests` row per
  organization, linked to the account.
- **Help** is a WhatsApp link to the property (the number in the site's contact data) that carries the booking code.
  Support through Lagunear itself is a later decision.
- **Not in stage 1**: changing the email address, deleting the account, searching by booking code in the owner and
  platform panels, retiring the code + 4 digits lookup.

## Stages (each needs explicit approval to start)

1. Guest accounts, mandatory at booking, guest panel, new `cuenta` host.
2. Reviews, owner replies, public section, platform moderation.
3. Owner rating of guests.

## Consequences

- One more step before paying: some guests will give up. Mitigation: the form is the only place asked, in-page code.
- More email through Resend (verification codes, resets) and more load on Supabase Auth limits.
- Support gets password resets and "I can't log in" cases.
- Deleting an account must not delete the reviews (they are immutable): the review stays with the name replaced by
  "Huésped anónimo". Needs legal advice (data protection law) before launch, like the privacy policy.
- A person who is both an owner and a guest needs a different email for each role until we decide otherwise.
- Leaked-password protection in Supabase needs the Pro plan; plan to upgrade before this stage ships.
- Rules touched: 14 (rewritten), and 1, 2, 3, 21 apply to every new table and action. CLAUDE.md is edited only after
  approval.
