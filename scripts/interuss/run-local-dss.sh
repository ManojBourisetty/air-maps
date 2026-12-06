#!/usr/bin/env bash
# Runs the open-source InterUSS DSS (the reference ASTM F3411 / F3548 discovery service) locally, plus a dummy
# OAuth server, so Air Maps' Remote ID and strategic-coordination clients can be tested against the real thing.
#   ./scripts/interuss/run-local-dss.sh up      → DSS on http://localhost:8082, OAuth on http://localhost:8085/token
#   ./scripts/interuss/run-local-dss.sh down
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
KEYS="$HERE/.keys"
DSS_IMAGE="${DSS_IMAGE:-interuss/dss:latest}"
CRDB_IMAGE="${CRDB_IMAGE:-cockroachdb/cockroach:v24.1.3}"

if [ "${1:-up}" = "down" ]; then
  docker rm -f airmaps-dss airmaps-crdb >/dev/null 2>&1 || true
  pkill -f "dummy-oauth.ts" >/dev/null 2>&1 || true
  exit 0
fi

mkdir -p "$KEYS"
if [ ! -f "$KEYS/oauth.key" ]; then
  openssl genrsa -out "$KEYS/oauth.key" 2048 2>/dev/null
  openssl rsa -in "$KEYS/oauth.key" -pubout -out "$KEYS/oauth.pem" 2>/dev/null
fi

docker rm -f airmaps-dss airmaps-crdb >/dev/null 2>&1 || true
docker run -d --name airmaps-crdb --network host "$CRDB_IMAGE" start-single-node --insecure --listen-addr=127.0.0.1:26257 --http-addr=127.0.0.1:8090 >/dev/null
until docker exec airmaps-crdb ./cockroach sql --insecure --host=127.0.0.1 -e 'select 1' >/dev/null 2>&1; do sleep 1; done

for schema in rid scd aux_; do
  docker run --rm --network host --entrypoint db-manager "$DSS_IMAGE" migrate \
    --schemas_dir "/db-schemas/$schema" --db_version latest --datastore_host 127.0.0.1 --datastore_port 26257 >/dev/null
done

docker run -d --name airmaps-dss --network host -v "$KEYS:/keys:ro" --entrypoint core-service "$DSS_IMAGE" \
  -addr :8082 -datastore_host 127.0.0.1 -datastore_port 26257 \
  -public_key_files /keys/oauth.pem -accepted_jwt_audiences localhost,127.0.0.1 \
  -enable_scd -allow_http_base_urls -locality local -public_endpoint http://localhost:8082 -log_format console >/dev/null

(cd "$HERE/../.." && nohup npx tsx scripts/interuss/dummy-oauth.ts "$KEYS/oauth.key" 8085 >"$HERE/.keys/oauth.log" 2>&1 &)
until curl -sf "http://localhost:8082/healthy" >/dev/null 2>&1; do sleep 1; done
until curl -sf "http://localhost:8085/token?grant_type=client_credentials&scope=rid.display_provider&intended_audience=localhost&issuer=t" >/dev/null 2>&1; do sleep 1; done
echo "DSS: http://localhost:8082  OAuth: http://localhost:8085/token"
