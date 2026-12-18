-- Read-only. Run in SQL Editor before selecting any migration.
with expected(name, phase, policy) as (
  values ('tenants', 3, 'tenants_read'), ('memberships', 3, 'memberships_read'), ('projects', 3, 'projects_read'),
    ('brand_configurations', 3, 'brand_read'), ('publications', 3, 'publications_read'), ('approvals', 3, 'approvals_read'),
    ('audit_events', 3, 'audit_read'), ('telegram_connections', 4, 'telegram_connections_read'),
    ('telegram_deliveries', 4, 'telegram_delivery_read'), ('incoming_ideas', 4, 'telegram_inbox_read'),
    ('telegram_audit_events', 4, 'telegram_audit_read')
), present as (
  select expected.*, relation.oid is not null as installed,
    coalesce(relation.relkind = 'r' and relation.relrowsecurity, false) as rls,
    (select count(*) = 1 and bool_and(p.policyname = expected.policy and p.cmd = 'SELECT'
      and p.roles = array['authenticated']::name[])
      from pg_catalog.pg_policies p where p.schemaname = 'public' and p.tablename = expected.name) as policies_match
  from expected
  left join pg_catalog.pg_class relation on relation.oid = to_regclass('public.' || expected.name)
), invalid as (
  select count(*) filter (where installed and not rls) as missing_rls,
    count(*) filter (where installed and not policies_match) as unexpected_policy,
    count(*) filter (where installed and phase = 3) as stage,
    count(*) filter (where installed and phase = 4) as telegram
  from present
)
select case
    when to_regclass('auth.users') is null then 'stop_review_schema'
    when to_regclass('public.content_jobs') is not null
      or to_regclass('public.publication_review_versions') is not null
      or to_regclass('cfos_private.telegram_command_logins') is not null
      or to_regclass('cfos_private.content_runner_projects') is not null
      or to_regclass('cfos_private.telegram_review_callbacks') is not null then 'stop_review_schema'
    when missing_rls <> 0 or unexpected_policy <> 0 then 'stop_review_schema'
    when stage = 0 and telegram = 0 then 'empty'
    when stage = 7 and telegram = 0 then 'stage_only'
    when stage = 7 and telegram = 4 then 'ready'
    else 'stop_review_schema'
  end as migration_state,
  stage as stage_tables, telegram as telegram_tables, missing_rls as tables_without_rls
from invalid;
