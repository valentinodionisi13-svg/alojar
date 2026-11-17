# 0025. "Quiero ser anfitrión": a guest asks to become a host

Status: proposed · 2026-11-16 (waiting for product owner approval). Nothing is built.

## Context

A person with a guest account may want to list their own property. Today they would need a second email. The
product owner wants a button in the guest panel (like Airbnb's) and to approve each request by hand, keeping the same
email. Rule 13 says organization roles never grant platform access, and rule 14 says a guest account never gives
access to `app` or `admin`. This ADR changes the wording of rule 14, so it needs approval before any code.

## Decision

- **One person, one Supabase Auth user, two separate sessions.** The guest keeps their `guest_accounts` row. When a
  request is approved, the same Auth user also gets a membership in a new organization. Nothing else is merged: the
  guest session (`sb-guest-auth`, `cuenta.`) and the panel session (host-only cookie, `app.`) stay separate, and each
  needs its own sign-in. Having a guest account never opens `app`, and having a membership never opens `cuenta`
  data of other people. Rule 14 is reworded: "a guest *session* never gives access to `app` or `admin`".
- **Request.** Button "Quiero ser anfitrión" in the guest panel opens a short form: property name, city, type
  (cabañas, hotel, departamentos), number of units, WhatsApp. It creates a row in `host_requests`
  (`guest_account_id`, form fields, `status` pending | approved | rejected, timestamps). One open request per
  account. The organization id is never sent by the client (rule 2).
- **Approval.** Only the platform owner (MFA, aal2) sees the list in `admin.` and approves or rejects, with an
  optional reason. Approving creates the organization on the default plan, makes the guest's Auth user its owner
  (membership), records an audit entry, and sends the person an email saying their panel is ready at `app.`.
  Rejecting only changes the status and notifies them. There is no automatic approval.
- **The platform owner's own account** can never make a request or hold a guest account (rules 12 and 13 stay).
- **Data.** `host_requests` is a platform table, not a business table: RLS lets a guest read only their own
  request, and only database functions called by the platform owner change its status. SQL test for both.
- **UI.** After approval the guest panel shows a link to the host panel. The landing and sign-in texts say that
  hosts and guests use separate sign-ins even with the same email and password.

## Consequences

- No second email needed. The same password works in both places, but a session in one never carries to the other.
- If a host later deletes their organization, the guest account stays.
- Plan choice and billing are not part of this ADR: the request creates the organization on the default plan and the
  owner changes it from the platform panel as today.
- Needs: migration (table, functions, RLS, leak test), guest form, platform list with approve and reject, two
  email texts, Spanish messages, tests. Estimated as one small stage.

## Open questions for the product owner

1. Is the form above enough, or should it ask for more (CUIT, address)?
2. Should a rejected person be able to ask again right away, or after some days?
3. Which plan does a new organization start on?
