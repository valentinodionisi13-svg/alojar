# 0016. Bookings: guests apart from users, price by night, state changes through functions

Status: accepted · 2026-11-11 (product owner chose guest data, states, price and cancellation rules in Phase 3)

## Decision

- **Guests** live in `guests`, a table with no link to panel users (rule 14). A guest has a name, a phone
  and an optional email. Each booking creates its own guest row; merging repeat guests is not built.
- **Bookings** (`bookings`) hold one stay `[check_in, check_out)` on one unit, the guest, the number of people,
  the total in integer minor units with the currency, a six-character code and the state.
- **States**: `confirmed` → `checked_in` → `checked_out`, plus `cancelled` (only from `confirmed`).
  There is no "pending payment" state: payments are Phase 4 and will be a separate record.
- **Price** is the sum of each night: the season that covers the night, else the base rate (ADR 0015).
  `booking_nights` stores the price of every night, so the total can always be explained.
  The person at the desk may type a different total when creating; the booking is then marked `price_adjusted`.
  The minimum nights come from the rate of the check-in night.
- **Writes only through functions.** `create_booking`, `set_booking_status` and `cancel_booking` are the only
  writers of `bookings`, `booking_nights` and the `booking` rows of `unit_occupancy` (rule 4). Members get
  `select` only. They re-check organization, property scope, permission and that the organization is active.
- **Unit choice**: the function picks the first free unit (by order, then name) for the whole stay, or uses the
  unit the person chose. A pooled stay never splits across slots (ADR 0005). The `no_overlap` constraint is
  untouched; it is what refuses a second booking on the same dates, even from two people at once.
- **Cancelling** marks the booking `cancelled` (reason and time kept) and releases its occupancy row, so the dates
  are free again. Refund rules belong to payments (Phase 4). A stay already checked in cannot be cancelled.
- **Guest data in logs**: `phone` joins the redacted columns of the audit trigger, with name, email and notes.
- A unit with an active booking or block that ends after today cannot be archived (`unit_in_use`).
- Check-in dates in the past are refused, using the property's time zone for "today".

## Consequences

- The booking screen asks for a price quote first (`quote_stay`) and confirms with `create_booking`, which
  recalculates the price on the server; the screen price is informational.
- Public booking by guests (Phase 5) will call the same engine with a guest-facing entry point and holds;
  `hold` occupancy and `payments` are not touched here.
- Changing dates or moving a booking to another unit is not built: cancel and book again.
