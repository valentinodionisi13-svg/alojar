-- REVERSAL of M2b (20261118000006): new objects get Supabase's default privileges for service_role again.
alter default privileges for role postgres in schema public grant all on tables    to service_role;
alter default privileges for role postgres in schema public grant all on sequences to service_role;
alter default privileges for role postgres in schema public grant all on functions to service_role;
