#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

container=$(docker run --rm --detach --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=cfos_test postgres:17)
trap 'docker stop "$container" >/dev/null' EXIT
for ((attempt = 0; attempt < 30; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d cfos_test >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d cfos_test

psql_in() {
  local database=$1
  shift
  docker exec -i "$container" psql -X -q --set=ON_ERROR_STOP=1 -U postgres -d "$database" "$@"
}

migrations=(supabase/migrations/*.sql)
stage_migration=supabase/migrations/20261121000000_tenant_workflow.sql
inbox_migration=supabase/migrations/20261121010000_telegram_inbox.sql
strategy_migration=supabase/migrations/20261125120000_strategy_center.sql
storytelling_migration=supabase/migrations/20261126090000_storytelling.sql
multimedia_migration=supabase/migrations/20261126160000_multimedia.sql
private_media_migration=supabase/migrations/20261127120000_private_media.sql
rc_migration=supabase/migrations/20261127150000_release_candidate.sql
month_migration=supabase/migrations/20261213010000_monthly_planner.sql
apply_production_migrations() {
  for migration in "${migrations[@]}"; do
    if [[ "$migration" != "$stage_migration" && "$migration" != "$inbox_migration" && "$migration" != "$strategy_migration" && "$migration" != "$storytelling_migration" && "$migration" != "$multimedia_migration" && "$migration" != "$private_media_migration" && "$migration" != "$rc_migration" && "$migration" != "$month_migration" ]]; then
      psql_in "$1" < "$migration"
    fi
  done
}
apply_migrations() {
  for migration in "${migrations[@]}"; do psql_in "$1" < "$migration"; done
}
[[ $(psql_in cfos_test -At < supabase/operators/content-runner-cron-preflight.sql) == $'pg_cron|\npg_net|\nsupabase_vault|' ]]
[[ -z $(psql_in cfos_test -At < supabase/operators/content-runner-cron.disabled.sql) ]]
psql_in cfos_test < tests/db/auth-stub.sql
[[ $(psql_in cfos_test -At < supabase/operators/pilot-preflight.sql) == 'empty|0|0|0' ]]
psql_in cfos_test < "$stage_migration"
[[ $(psql_in cfos_test -At < supabase/operators/pilot-preflight.sql) == 'stage_only|7|0|0' ]]
psql_in cfos_test -c "insert into public.tenants (name) values ('Upgrade fixture')"
before=$(psql_in cfos_test -At < tests/db/stage-rls-contract.sql)
psql_in cfos_test < "$inbox_migration"
after=$(psql_in cfos_test -At < tests/db/stage-rls-contract.sql)
[[ "$before" == "$after" ]]
[[ $(psql_in cfos_test -Atc "select name from public.tenants") == 'Upgrade fixture' ]]
psql_in cfos_test -c "delete from public.tenants where name = 'Upgrade fixture'"
[[ $(psql_in cfos_test -At < supabase/operators/pilot-preflight.sql) == 'ready|7|4|0' ]]
upgrade_state=$({
  printf '%s\n' 'begin;' 'create table public.content_jobs (fixture integer);'
  cat supabase/operators/pilot-preflight.sql
  printf '%s\n' 'rollback;'
} | psql_in cfos_test -At)
[[ "$upgrade_state" == 'stop_review_schema|7|4|0' ]]
psql_in cfos_test < supabase/operators/telegram-worker.sql
psql_in cfos_test < supabase/operators/telegram-worker.sql
psql_in cfos_test -c "grant select (id) on public.tenants to cfos_telegram_login"
if role_check=$(psql_in cfos_test < supabase/operators/telegram-worker.sql 2>&1); then
  echo 'Worker preflight failed to detect an unsafe column grant.'
  exit 1
fi
[[ "$role_check" == *'privileges differ from the restricted worker grants'* ]]
psql_in cfos_test -c "revoke select (id) on public.tenants from cfos_telegram_login"

psql_in cfos_test -c "insert into auth.users values ('10000000-0000-0000-0000-000000000011', now())"
sed 's/OWNER_UUID/10000000-0000-0000-0000-000000000011/' supabase/operators/pilot-owner.sql | psql_in cfos_test
sed 's/OWNER_UUID/10000000-0000-0000-0000-000000000011/' supabase/operators/pilot-owner.sql | psql_in cfos_test
[[ $(psql_in cfos_test -Atc "select count(*) from public.memberships where role = 'owner'") == 1 ]]
# The standard RLS fixtures expect an empty database.
psql_in cfos_test -c "delete from public.memberships where user_id = '10000000-0000-0000-0000-000000000011'"
psql_in cfos_test -c "delete from public.tenants where name = 'Russia: The Real Cost'"
psql_in cfos_test -c "delete from auth.users where id = '10000000-0000-0000-0000-000000000011'"
echo 'Additive Telegram migration preserved all existing RLS policies, ACLs and fixture data.'
docker exec "$container" createdb -U postgres -T cfos_test cfos_upgrade
psql_in cfos_upgrade < tests/db/production-upgrade.sql
[[ $(psql_in cfos_upgrade -At < supabase/operators/pilot-preflight.sql) == 'ready|7|4|0' ]]
legacy_contract() {
  psql_in cfos_upgrade -At < tests/db/stage-rls-contract.sql
  psql_in cfos_upgrade -Atc "select i.id, i.body, i.status, c.id, c.activated_at, d.status
    from public.incoming_ideas i join public.telegram_deliveries d using (tenant_id, project_id, bot_id, update_id)
    join public.telegram_connections c on (c.tenant_id, c.project_id, c.id) = (d.tenant_id, d.project_id, d.connection_id)"
}
legacy_before=$(legacy_contract)
[[ "$legacy_before" == *'Legacy Telegram idea|new|'*'|sent' ]]
apply_production_migrations cfos_upgrade
psql_in cfos_upgrade < supabase/operators/telegram-worker.sql
[[ $(legacy_contract) == "$legacy_before" ]]
[[ $(psql_in cfos_upgrade -Atc "select v.body from public.publication_review_versions v join public.approvals a using (tenant_id, project_id, publication_id, review_revision)") == 'Legacy copy' ]]
psql_in cfos_upgrade < supabase/production-rollback.sql
[[ $(legacy_contract) == "$legacy_before" ]]
[[ $(psql_in cfos_upgrade -Atc "select body || ':' || status from public.publications") == 'Legacy copy:approved' ]]
echo 'Populated upgrade and rollback preserved the legacy approval, activated Telegram link, delivered Inbox idea and Stage RLS/ACL contract.'

apply_production_migrations cfos_test
[[ $(psql_in cfos_test -At < supabase/operators/pilot-preflight.sql) == 'stop_review_schema|7|4|0' ]]
psql_in cfos_test < tests/db/rls.sql
psql_in cfos_test < tests/db/telegram.sql

psql_in cfos_test -c "insert into public.tenants (name) values ('Restore fixture')"
docker exec "$container" pg_dump -U postgres -Fc -f /tmp/cfos-backup.dump cfos_test
psql_in cfos_test < supabase/production-rollback.sql
psql_in cfos_test < supabase/telegram-rollback.sql
psql_in cfos_test < supabase/rollback.sql
[[ $(psql_in cfos_test -Atc "select to_regclass('public.tenants') is null and to_regclass('auth.users') is not null") == t ]]
apply_migrations cfos_test
psql_in cfos_test < supabase/monthly-planner-rollback.sql
psql_in cfos_test < supabase/release-candidate-rollback.sql
psql_in cfos_test < supabase/private-media-rollback.sql
psql_in cfos_test < supabase/multimedia-rollback.sql
psql_in cfos_test < supabase/storytelling-rollback.sql
psql_in cfos_test < supabase/strategy-center-rollback.sql

docker exec "$container" createdb -U postgres cfos_restore
docker exec "$container" pg_restore --exit-on-error -U postgres -d cfos_restore /tmp/cfos-backup.dump
[[ $(psql_in cfos_restore -Atc 'select name from public.tenants') == 'Restore fixture' ]]
psql_in cfos_restore -c "delete from public.tenants where name = 'Restore fixture'"
psql_in cfos_restore < tests/db/rls.sql
psql_in cfos_restore < tests/db/telegram.sql
echo 'Rollback, migration reapplication, backup and restore verified on disposable PostgreSQL.'
node tests/db/telegram-webhook.mjs "$container"
node tests/db/telegram-production.mjs "$container"

# Run the legacy workflow contracts against their schema, then exercise the additive launch gate on the same database.
psql_in cfos_test < tests/db/strategy-center-bootstrap.sql
psql_in cfos_test < "$strategy_migration"
psql_in cfos_test < tests/db/strategy-center.sql
psql_in cfos_test < supabase/strategy-center-rollback.sql
[[ $(psql_in cfos_test -Atc "select body || ':' || status from public.publications where title = 'Legacy strategy test draft'") == 'Original draft body:draft' ]]
[[ $(psql_in cfos_test -Atc "select to_regclass('public.strategy_center_versions') is null") == t ]]
psql_in cfos_test < "$strategy_migration"
psql_in cfos_test < tests/db/strategy-center.sql
echo 'Strategy versions, launch gate, RLS, rollback and reapplication passed with an existing draft.'

psql_in cfos_test < "$storytelling_migration"
psql_in cfos_test -v storytelling=1 < tests/db/strategy-center.sql
psql_in cfos_test < supabase/storytelling-rollback.sql
[[ $(psql_in cfos_test -Atc "select to_regclass('public.storytelling_versions') is null and to_regclass('public.strategy_center_versions') is not null") == t ]]
psql_in cfos_test < "$storytelling_migration"
psql_in cfos_test -v storytelling=1 < tests/db/strategy-center.sql
echo 'Storytelling financial projection, roles, numeric copy protection, idempotence, rollback and reapplication passed.'

psql_in cfos_test < "$multimedia_migration"
psql_in cfos_test -v storytelling=1 -v multimedia=1 < tests/db/strategy-center.sql
psql_in cfos_test < supabase/multimedia-rollback.sql
[[ $(psql_in cfos_test -Atc "select to_regclass('public.multimedia_assets') is null and to_regclass('public.storytelling_versions') is not null") == t ]]
psql_in cfos_test < "$multimedia_migration"
psql_in cfos_test -v storytelling=1 -v multimedia=1 < tests/db/strategy-center.sql
echo 'Multimedia privacy, optimistic locking, visual approval, scheduling and rollback passed.'

psql_in cfos_test < tests/db/storage-stub.sql
psql_in cfos_test < "$private_media_migration"
psql_in cfos_test -v storytelling=1 -v multimedia=1 -v private_media=1 < tests/db/strategy-center.sql
psql_in cfos_test < supabase/private-media-rollback.sql
[[ $(psql_in cfos_test -Atc "select not public from storage.buckets where id='cfos-private-media'") == t ]]
psql_in cfos_test < "$private_media_migration"
echo 'Private media Storage policies, quota, scoped leases, idempotence and rollback passed.'

psql_in cfos_test < "$rc_migration"
psql_in cfos_test -v storytelling=1 -v multimedia=1 -v private_media=1 -v rc=1 < tests/db/strategy-center.sql
psql_in cfos_test < supabase/release-candidate-rollback.sql
[[ $(psql_in cfos_test -Atc "select to_regclass('public.project_currency_versions') is null and to_regclass('public.storytelling_versions') is not null") == t ]]
psql_in cfos_test < "$rc_migration"
echo 'Release candidate historical currency, privacy, owner time, and empty-schema rollback passed.'

psql_in cfos_test < "$month_migration"
psql_in cfos_test < tests/db/monthly-planner.sql
psql_in cfos_test < supabase/monthly-planner-rollback.sql
[[ $(psql_in cfos_test -Atc "select to_regprocedure('public.cfos_plan_drafts(uuid,uuid,integer,date,jsonb)') is null") == t ]]
psql_in cfos_test < "$month_migration"
echo 'Atomic monthly planning, replay, tenant boundaries, roles, stale revisions and rollback passed.'
