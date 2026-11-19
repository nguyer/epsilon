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
# Run HTTP checks inside the app container so local Docker/WSL loopback
# forwarding does not affect the test. The app still binds its published port.
"$docker_bin" exec -i -e SMOKE_BASE_URL=http://127.0.0.1:3001 -e SMOKE_STATE_FILE=/tmp/epsilon-smoke-state.json "$app_id" node --input-type=module < scripts/smoke-container.mjs
"${compose[@]}" restart app
"${compose[@]}" up -d --wait --wait-timeout 120
"$docker_bin" exec -i -e SMOKE_BASE_URL=http://127.0.0.1:3001 -e SMOKE_STATE_FILE=/tmp/epsilon-smoke-state.json "$app_id" node --input-type=module - --verify < scripts/smoke-container.mjs
