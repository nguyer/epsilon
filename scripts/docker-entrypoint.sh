#!/bin/sh
set -eu
# Older Compose files invoke TypeScript entrypoints. Translate those exact commands
# before Node starts, preserving upgrades without shipping the TypeScript toolchain.
if [ "$#" -ge 4 ] && [ "$1" = node ] && [ "$2" = --import ] && [ "$3" = tsx ]; then
  case "$4" in
    packages/database/src/migrate.ts) entrypoint=/app/dist/migrate.js ;;
    apps/api/src/server.ts) entrypoint=/app/dist/server.js ;;
    apps/api/src/bootstrap-admin.ts) entrypoint=/app/dist/bootstrap-admin.js ;;
    *) exec "$@" ;;
  esac
  shift 4
  exec node "$entrypoint" "$@"
fi
exec "$@"
