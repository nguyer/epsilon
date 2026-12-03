#!/usr/bin/env bash
set -euo pipefail
project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"
docker_bin="${DOCKER_BIN:-docker}"
# Always use a new, dedicated project. Cleanup must never touch a developer stack.
smoke_project="epsilon-smoke-${RANDOM}-${RANDOM}"
compose=("$docker_bin" compose --env-file /dev/null -p "$smoke_project" -f compose.images.yaml)
export EPSILON_IMAGE="${EPSILON_IMAGE:-epsilon:ci}"
export EPSILON_BIND_ADDRESS=127.0.0.1 EPSILON_PORT=0
# Poll quickly in isolated smoke projects; production defaults remain unchanged.
export DB_HEALTHCHECK_INTERVAL=2s APP_HEALTHCHECK_INTERVAL=2s
export POSTGRES_PASSWORD="$(node --input-type=module -e 'import {randomBytes} from "node:crypto"; console.log(randomBytes(24).toString("hex"))')"
cleanup() {
  result=$?
  if [ "$result" -ne 0 ]; then "${compose[@]}" logs --no-color --tail=100 || true; fi
  "${compose[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
  exit "$result"
}
trap cleanup EXIT
"${compose[@]}" up -d --wait --wait-timeout 120
app_id="$("${compose[@]}" ps -q app)"
test "$("$docker_bin" exec "$app_id" id -u)" != 0
# Compiled production packaging must not accidentally rely on development tools.
"$docker_bin" exec -i "$app_id" node --input-type=module <<'NODE'
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire('/app/package.json');
for (const name of ['tsx', 'typescript', 'vite', 'turbo', 'drizzle-kit'])
  assert.throws(() => require.resolve(name));
for (const file of ['dist/server.js', 'dist/migrate.js', 'dist/bootstrap-admin.js', 'drizzle/meta/_journal.json', 'apps/admin/dist/index.html'])
  assert.ok(existsSync('/app/' + file), file);
assert.equal(existsSync('/app/src'), false);
console.log('Compiled production package verified.');
NODE
# Test administrator initialization on a separate database so the normal interactive
# registration checks below still exercise a completely fresh installation.
db_id="$("${compose[@]}" ps -q db)"
"$docker_bin" exec "$db_id" psql -U church -d church -c 'CREATE DATABASE epsilon_bootstrap'
bootstrap_url="postgres://church:$POSTGRES_PASSWORD@db:5432/epsilon_bootstrap"
"${compose[@]}" run --rm -T -e DATABASE_URL="$bootstrap_url" migrate node dist/migrate.js
# Older Compose command must still resolve to the compiled migration runner.
"${compose[@]}" run --rm -T -e DATABASE_URL="$bootstrap_url" migrate node --import tsx packages/database/src/migrate.ts
"${compose[@]}" run --rm -T -e DATABASE_URL="$bootstrap_url" migrate node --input-type=module < scripts/smoke-bootstrap.mjs
# Run HTTP checks inside the app container so local Docker/WSL loopback
# forwarding does not affect the test. The app still binds its published port.
"$docker_bin" exec -i -e SMOKE_BASE_URL=http://127.0.0.1:3001 -e SMOKE_STATE_FILE=/tmp/epsilon-smoke-state.json "$app_id" node --input-type=module < scripts/smoke-container.mjs
"${compose[@]}" restart app
"${compose[@]}" up -d --wait --wait-timeout 120
"$docker_bin" exec -i -e SMOKE_BASE_URL=http://127.0.0.1:3001 -e SMOKE_STATE_FILE=/tmp/epsilon-smoke-state.json "$app_id" node --input-type=module - --verify < scripts/smoke-container.mjs
