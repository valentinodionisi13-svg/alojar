-- Test helper (R-02). Reproduces what Supabase configures in every project, as seen in pg_default_acl
-- on 2026-11-17: for objects created by role postgres in schema public, tables, sequences and functions are granted
-- to anon, authenticated and service_role. There are NO global (schema-less) default entries, so PUBLIC keeps
-- PostgreSQL's built-in EXECUTE on new functions. ALTER DEFAULT PRIVILEGES takes ONE object type per statement.
-- Local only. Never run against a real Supabase project.
alter default privileges for role postgres in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
