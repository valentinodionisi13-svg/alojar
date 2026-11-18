-- R-02, M2: a new table, sequence or function must NOT be open to anon, authenticated or PUBLIC until a migration grants it.
--
-- Affects only objects created by role postgres AFTER this runs; existing objects are untouched.
-- PostgreSQL gives EXECUTE on every new function to PUBLIC by built-in default, and a schema-level REVOKE cannot remove it
-- (tested): only the global form in (b) does. That form also covers extensions installed later by postgres, so (c) keeps the
-- extensions schema reachable, as today.
-- service_role is not touched here (its defaults are closed by M2b, 20261118000006, after M3b).
-- Reversal: supabase/reversals/R_M2.sql.

-- (a) Schema-level entries that Supabase adds for public: remove anon and authenticated.
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;

-- (b) PostgreSQL gives EXECUTE on every new function to PUBLIC by built-in default. A schema-level REVOKE cannot
--     remove that (verified: functions stayed callable by anon and authenticated). Only the global form can.
alter default privileges for role postgres revoke execute on functions from public;

-- (c) The global form also covers extensions installed later by postgres: keep their functions reachable,
--     as they are today, but only in the schema Supabase uses for extensions.
alter default privileges for role postgres in schema extensions grant execute on functions to public;
