#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

cert_dir=$(mktemp -d)
container=
cleanup() {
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
