-- REVERSAL of M1b (20261118000002): removes the guard on guests.guest_account_id. Apply before R_M1.
drop trigger if exists guests_guard_account_link on public.guests;
drop function if exists private.guard_guest_account_link();
