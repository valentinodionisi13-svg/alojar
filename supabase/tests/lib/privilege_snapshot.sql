-- Complete, order-independent description of every privilege and of the objects that matter (READ-ONLY).
-- Used by scripts/test-db.sh (scenario "reversals") to prove that a reversal restores EXACTLY the previous state:
-- privileges of tables, columns, functions, sequences and schemas, default privileges, triggers, function definitions and policies.
-- Run it with: psql -X -At -f supabase/tests/lib/privilege_snapshot.sql | sort
-- Canonical, order-independent description of every privilege and of the objects that matter. READ-ONLY.
with x as (
  select 'REL' k, n.nspname||'.'||c.relname||' ['||c.relkind::text||']' o, a.grantor::regrole::text||'->'||coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')||' '||a.privilege_type||case when a.is_grantable then ' (grant option)' else '' end d
    from pg_class c join pg_namespace n on n.oid=c.relnamespace,
         lateral aclexplode(coalesce(c.relacl, acldefault((case c.relkind when 'S' then 's' else 'r' end)::"char", c.relowner))) a
   where n.nspname in ('public','private') and c.relkind in ('r','p','v','m','S','f')
  union all
  select 'COL', n.nspname||'.'||c.relname||'.'||t.attname, a.grantor::regrole::text||'->'||coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')||' '||a.privilege_type
    from pg_attribute t join pg_class c on c.oid=t.attrelid join pg_namespace n on n.oid=c.relnamespace, lateral aclexplode(t.attacl) a
   where n.nspname in ('public','private') and t.attacl is not null and t.attnum>0 and not t.attisdropped
  union all
  select 'FUN', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', a.grantor::regrole::text||'->'||coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')||' '||a.privilege_type
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace, lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
   where n.nspname in ('public','private')
  union all
  select 'SCH', s.nspname, a.grantor::regrole::text||'->'||coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')||' '||a.privilege_type
    from pg_namespace s, lateral aclexplode(coalesce(s.nspacl, acldefault('n', s.nspowner))) a where s.nspname in ('public','private','extensions')
  union all
  select 'DEF', 'owner='||d.defaclrole::regrole::text||' schema='||coalesce(nullif(d.defaclnamespace::regnamespace::text,'-'),'<GLOBAL>')||' type='||d.defaclobjtype::text, a.grantor::regrole::text||'->'||coalesce(nullif(a.grantee::regrole::text,'-'),'PUBLIC')||' '||a.privilege_type
    from pg_default_acl d, lateral aclexplode(d.defaclacl) a
  union all
  select 'TRG', n.nspname||'.'||c.relname||' trigger '||t.tgname, 'enabled='||t.tgenabled::text
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','private')
  union all
  select 'DEF-FN', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', 'owner='||p.proowner::regrole::text||' md5='||md5(pg_get_functiondef(p.oid))
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind='f'
  union all
  select 'POLICY', n.nspname||'.'||c.relname||' '||pol.polname, md5(coalesce(pg_get_expr(pol.polqual,pol.polrelid),'')||coalesce(pg_get_expr(pol.polwithcheck,pol.polrelid),'')||pol.polcmd::text)
    from pg_policy pol join pg_class c on c.oid=pol.polrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private')
)
select k||' | '||o||' | '||d from x order by 1;
