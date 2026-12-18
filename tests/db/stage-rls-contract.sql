-- Compare the Phase 3 flags, ACLs and policies before and after adding Telegram.
select c.relname, c.relrowsecurity, c.relforcerowsecurity, c.relacl
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in (
    'tenants', 'memberships', 'projects', 'brand_configurations', 'publications', 'approvals', 'audit_events'
  ) order by c.relname;
select tablename, policyname, permissive, roles, cmd, qual, with_check
  from pg_catalog.pg_policies where schemaname = 'public' and tablename in (
    'tenants', 'memberships', 'projects', 'brand_configurations', 'publications', 'approvals', 'audit_events'
  ) order by tablename, policyname;
