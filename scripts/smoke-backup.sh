#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
docker="${DOCKER_BIN:-docker}"
name="epsilon-recovery-${RANDOM}-${RANDOM}"
cleanup() { result=$?; "$docker" rm -f "$name" >/dev/null 2>&1 || true; exit "$result"; }
trap cleanup EXIT
"$docker" run --rm -d --name "$name" -e POSTGRES_USER=church -e POSTGRES_PASSWORD=isolated-recovery-test -e POSTGRES_DB=church postgres:17-alpine >/dev/null
ready=false
for attempt in {1..60}; do
  if "$docker" exec "$name" pg_isready -h 127.0.0.1 -U church >/dev/null 2>&1; then ready=true; break; fi
  sleep 1
done
test "$ready" = true
# Writable ephemeral test container; its source and restore targets disappear with it.
"$docker" run --rm -i --user 0:0 --network "container:$name" --entrypoint node \
  -e DATABASE_URL=postgres://church:isolated-recovery-test@127.0.0.1:5432/church \
  -e APPLICATION_IMAGE="${EPSILON_IMAGE:-epsilon:ci}" \
  "${EPSILON_BACKUP_IMAGE:-epsilon:backup-ci}" --input-type=module < scripts/smoke-backup.mjs
