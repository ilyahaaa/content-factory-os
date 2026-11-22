#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

cert_dir=$(mktemp -d)
container=
runner_pids=()
cleanup() {
  if (( ${#runner_pids[@]} )); then
    kill "${runner_pids[@]}" 2>/dev/null || true
    wait "${runner_pids[@]}" || true
  fi
  if [[ -n "$container" ]]; then docker stop "$container" >/dev/null; fi
  rm -rf -- "$cert_dir"
}
trap cleanup EXIT
export CFOS_TLS_TEST_PASSWORD="$(openssl rand -hex 24)"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=CFOS disposable test CA' \
  -keyout "$cert_dir/ca.key" -out "$cert_dir/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj '/CN=localhost' -keyout "$cert_dir/server.key" \
  -out "$cert_dir/server.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n' > "$cert_dir/server.ext"
openssl x509 -req -in "$cert_dir/server.csr" -CA "$cert_dir/ca.pem" -CAkey "$cert_dir/ca.key" \
  -CAcreateserial -out "$cert_dir/server.crt" -days 1 -extfile "$cert_dir/server.ext" 2>/dev/null

container=$(docker run --rm --detach -p 127.0.0.1::5432 -e POSTGRES_PASSWORD="$CFOS_TLS_TEST_PASSWORD" \
  -e POSTGRES_DB=cfos_tls_test postgres:17)
for ((attempt = 0; attempt < 30; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d cfos_tls_test >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_in() {
  docker exec -i "$container" psql -X -q --set=ON_ERROR_STOP=1 -U postgres -d cfos_tls_test "$@"
}
psql_in < tests/db/auth-stub.sql
for migration in supabase/migrations/*.sql; do psql_in < "$migration"; done
psql_in < supabase/operators/telegram-worker.sql
psql_in -v "test_password=$CFOS_TLS_TEST_PASSWORD" <<'SQL'
alter role cfos_telegram_login with login password :'test_password';
SQL

docker cp "$cert_dir/server.key" "$container:/tmp/cfos-test.key"
docker cp "$cert_dir/server.crt" "$container:/tmp/cfos-test.crt"
docker exec "$container" chown postgres:postgres /tmp/cfos-test.key /tmp/cfos-test.crt
docker exec "$container" chmod 0600 /tmp/cfos-test.key
psql_in <<'SQL'
alter system set ssl_cert_file = '/tmp/cfos-test.crt';
alter system set ssl_key_file = '/tmp/cfos-test.key';
alter system set ssl = 'on';
select pg_reload_conf();
SQL
for ((attempt = 0; attempt < 20; attempt++)); do
  if [[ $(psql_in -Atc 'show ssl') == on ]]; then break; fi
  sleep 1
done
[[ $(psql_in -Atc 'show ssl') == on ]]
port=$(docker port "$container" 5432/tcp)
for verification in untrusted wrong-host trusted; do
  node --conditions=react-server tests/db/telegram-tls.mjs "$verification" "${port##*:}" "$cert_dir/ca.pem"
done

# Start the actual local process with an empty queue, then enqueue through the restricted Telegram RPC.
psql_in -v "test_password=$CFOS_TLS_TEST_PASSWORD" <<'SQL'
create role cfos_content_login login inherit in role cfos_content_runner password :'test_password';
insert into auth.users (id) values ('10000000-0000-0000-0000-000000000001');
insert into public.tenants (id, name) values ('aaaaaaaa-0000-0000-0000-000000000001', 'Runner fixture');
insert into public.memberships (tenant_id, user_id, role)
  values ('aaaaaaaa-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'owner');
select set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001"}', false);
select cfos_create_project('aaaaaaaa-0000-0000-0000-000000000001', 'Runner project', 'Audience', 'Voice') project \gset
insert into cfos_private.content_runner_projects values
  ('cfos_content_login', 'aaaaaaaa-0000-0000-0000-000000000001', :'project');
insert into cfos_private.telegram_command_logins values ('cfos_telegram_login', 415);
select cfos_telegram_request_actor_link('aaaaaaaa-0000-0000-0000-000000000001', :'project', 415, 801, 801) code \gset
set session authorization cfos_telegram_login;
select cfos_telegram_receive(415, 1000, 801, 801, 1000, now(), 'pair', :'code') is not null;
SQL
for runner in 1 2; do
  CONTENT_RUNNER_DATABASE_URL="postgresql://cfos_content_login:$CFOS_TLS_TEST_PASSWORD@localhost:${port##*:}/cfos_tls_test" \
    CONTENT_RUNNER_DATABASE_CA="$(cat "$cert_dir/ca.pem")" \
    node scripts/content-runner.ts --watch > "$cert_dir/runner-$runner.log" 2>&1 &
  runner_pids+=("$!")
done
runner_connections() {
  psql_in -Atc "select count(*) from pg_stat_activity join pg_stat_ssl using (pid) where usename = 'cfos_content_login' and ssl"
}
for ((attempt = 0; attempt < 20; attempt++)); do
  if [[ $(runner_connections) == 2 ]]; then break; fi
  sleep 1
done
kill -0 "${runner_pids[@]}"
[[ $(runner_connections) == 2 ]]
psql_in <<'SQL'
set session authorization cfos_telegram_login;
select cfos_telegram_receive(415, 1001, 801, 801, 1001, now(), 'command', '/new Synthetic runner smoke') is not null;
SQL
for ((attempt = 0; attempt < 20; attempt++)); do
  if [[ $(psql_in -Atc "select status from content_jobs") == completed ]]; then break; fi
  sleep 1
done
[[ $(psql_in -Atc "select status || ':' || attempt from content_jobs") == 'completed:1' ]]
[[ $(psql_in -Atc 'select count(*) from publications') == 1 ]]
kill -TERM "${runner_pids[@]}"
for runner_pid in "${runner_pids[@]}"; do wait "$runner_pid"; done
runner_pids=()
echo 'Two local TLS watch runners processed one newly queued job exactly once and exited on SIGTERM.'
