# 0019. Public property sites: direct booking with online or transfer payment

Status: accepted · 2026-11-12 (scope and technical points approved by the product owner)

## Chosen by the product owner

- A guest books directly on the property's site. Two ways to pay, chosen per organization:
  - Mercado Pago (ADR 0018): the booking confirms by itself when the payment is accredited.
  - Alias + WhatsApp: the site shows the organization's transfer alias and a button that opens WhatsApp with a prepared
    message (guest name, accommodation, dates, amount, booking code). The owner confirms the booking by hand.
  - An organization can offer one or both. With none configured, the site takes no bookings.
- The organization chooses whether the guest pays the deposit or the full amount, and the deposit percentage (per property, ADR 0017).
- Dates are held 30 minutes while the guest pays with Mercado Pago.
- A transfer booking stays `pending_payment` until the owner confirms the receipt; it releases by itself when the
  hold the owner chose (default 24 hours) runs out.
- One site per property. Initial address: a subdomain of the platform (`<slug>.<root>`); a customer's own domain comes later.
- Templates are closed (ADR 0008): the client changes data (texts, photos, logo, colors, fonts, which sections show and
  in what order), never code. Six templates at launch: Cabañas, Costa, Urbano, Hostel, Departamentos, Hotel boutique.
- Each organization can upload a logo (and an optional light/dark variant); it uses the same file upload as photos.
- Template designs live in the design canvas.

## Decisions

1. **`property_sites`** table (organization_id, property_id unique, subdomain unique, template key, published flag, content as JSON
   validated by a Zod schema per template). RLS: the panel edits it with a permission; the public reads only published sites,
   only through functions, never the table.
2. **Public reads** (availability, quote, site content) are `SECURITY DEFINER` functions callable by `anon`, scoped by the site's
   subdomain, returning only what the page shows. Rate limited at the edge.
3. **A booking that waits for payment** has a new state, `pending_payment`, that holds the dates until `hold_expires_at` and
   releases them when it expires, fails or is cancelled. This extends ADR 0016 (`create_booking` stays the only writer;
   a new function creates the held booking and a job expires it). Mercado Pago confirmation happens in the webhook
   (ADR 0018), never from the browser. Transfer confirmation is a panel action with a permission.
4. **Guest identity** stays apart from panel users (rule 14): the guest enters name, phone and email; no account.
5. **The booking email** to the guest goes with this phase and uses Resend (new dependency, approved here).
   Sender from `src/config/brand.ts`, text in `messages/<locale>.json`, nothing personal in logs.
6. **Payment settings per organization**: accepted methods, transfer alias, WhatsApp number, deposit or full charge,
   transfer hold hours. Stored as data, never hardcoded (rule 15).

## Consequences

- The real end-to-end test of this phase needs the domain, staging and the Mercado Pago test account (same blocker as ADR 0018).
- Photos and logos (Phase 2 pending) are needed for the sites to look finished.
- The alias and WhatsApp number are public by design (they appear on the site); they are not secrets.
