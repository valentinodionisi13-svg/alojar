-- R-02, M2b (decision D17, approved): new tables, sequences and functions created by postgres in public are closed to service_role too
-- until a migration grants them, like M2 does for anon and authenticated. Without this, M3b would be undone by the next table that
-- someone creates.
--
-- DEPENDS ON M2 (20261118000003). Apply it after M3b (20261118000005): it only makes sense once service_role has been tightened.
-- Consequence: a future migration that creates a table, sequence or function used by service_role must grant it explicitly.
-- Reversal: supabase/reversals/R_M2b.sql.

alter default privileges for role postgres in schema public revoke all on tables    from service_role;
alter default privileges for role postgres in schema public revoke all on sequences from service_role;
alter default privileges for role postgres in schema public revoke all on functions from service_role;
