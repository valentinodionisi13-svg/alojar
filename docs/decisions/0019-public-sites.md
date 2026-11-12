# 0019. Public property sites: direct booking with an online deposit

Status: proposed · 2026-11-12 (scope chosen by the product owner; the technical decisions below wait for approval)

## Chosen by the product owner

- A guest books directly on the property's site and pays the deposit online with Mercado Pago; the booking confirms by itself.
- One site per property. Initial address: a subdomain of the platform (`<slug>.<root>`); a customer's own domain comes later.
- Templates are closed (ADR 0008): the client changes data (texts, photos, colors), never code.
- Template designs are reviewed in the design canvas before any code is written.

## Proposed (needs approval)

1. **`property_sites`** table (organization_id, property_id unique, subdomain unique, template key, published flag, content as JSON
   validated by a Zod schema per template). RLS: the panel edits it with a permission; the public reads only published sites,
   only through functions, never the table.
2. **Public reads** (availability, quote, site content) are `SECURITY DEFINER` functions callable by `anon`, scoped by the site's
   subdomain, returning only what the page shows. Rate limited at the edge.
3. **A booking that waits for payment** needs a new state, `pending_payment`, that holds the dates for a limited time and
   releases them when it expires or the payment fails. This extends ADR 0016 (`create_booking` stays the only writer; a new
   function creates the held booking and a job expires it). The confirmation happens in the Mercado Pago webhook
   (ADR 0018), never from the browser.
4. **Guest identity** stays apart from panel users (rule 14): the guest enters name, phone and email; no account.
5. **The booking email** to the guest (see roadmap) goes with this phase and needs Resend.

## Open questions for the product owner

- How long are dates held while the guest pays? (proposal: 30 minutes)
- If the property has no Mercado Pago account connected, does the site accept requests without payment, or stay closed?
- Does the deposit percentage of the property apply as it is, or can the client choose to charge the full amount?

## Consequences

- The real end-to-end test of this phase needs the domain, staging and the Mercado Pago test account (same blocker as ADR 0018).
- Photos (Phase 2 pending) are needed for the sites to look finished.
