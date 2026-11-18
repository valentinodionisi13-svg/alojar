-- REVERSAL of M2 (20261118000003): puts back Supabase's default privileges for anon and authenticated, and PostgreSQL's built-in
-- EXECUTE for PUBLIC on new functions.
alter default privileges for role postgres in schema public grant all on tables    to anon, authenticated;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated;
alter default privileges for role postgres grant execute on functions to public;                       -- resets the global entry
alter default privileges for role postgres in schema extensions revoke execute on functions from public; -- removes the exception entry
