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
apply_migrations() {
  for migration in "${migrations[@]}"; do psql_in "$1" < "$migration"; done
}
psql_in cfos_test < tests/db/auth-stub.sql
docker exec "$container" createdb -U postgres -T cfos_test cfos_upgrade
for migration in "${migrations[@]:0:2}"; do psql_in cfos_upgrade < "$migration"; done
psql_in cfos_upgrade < tests/db/production-upgrade.sql
psql_in cfos_upgrade < "${migrations[2]}"
[[ $(psql_in cfos_upgrade -Atc "select v.body from public.publication_review_versions v join public.approvals a using (tenant_id, project_id, publication_id, review_revision)") == 'Legacy copy' ]]
psql_in cfos_upgrade < supabase/production-rollback.sql
[[ $(psql_in cfos_upgrade -Atc "select body || ':' || status from public.publications") == 'Legacy copy:approved' ]]
echo 'Legacy review snapshot migration and rollback verified.'

apply_migrations cfos_test
psql_in cfos_test < tests/db/rls.sql
psql_in cfos_test < tests/db/telegram.sql

psql_in cfos_test -c "insert into public.tenants (name) values ('Restore fixture')"
docker exec "$container" pg_dump -U postgres -Fc -f /tmp/cfos-backup.dump cfos_test
psql_in cfos_test < supabase/production-rollback.sql
psql_in cfos_test < supabase/telegram-rollback.sql
psql_in cfos_test < supabase/rollback.sql
[[ $(psql_in cfos_test -Atc "select to_regclass('public.tenants') is null and to_regclass('auth.users') is not null") == t ]]
apply_migrations cfos_test

docker exec "$container" createdb -U postgres cfos_restore
docker exec "$container" pg_restore --exit-on-error -U postgres -d cfos_restore /tmp/cfos-backup.dump
[[ $(psql_in cfos_restore -Atc 'select name from public.tenants') == 'Restore fixture' ]]
psql_in cfos_restore -c "delete from public.tenants where name = 'Restore fixture'"
psql_in cfos_restore < tests/db/rls.sql
psql_in cfos_restore < tests/db/telegram.sql
echo 'Rollback, migration reapplication, backup and restore verified on disposable PostgreSQL.'
node tests/db/telegram-webhook.mjs "$container"
node tests/db/telegram-production.mjs "$container"
