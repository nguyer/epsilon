#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Own every resource and kubeconfig used by this test; never use the current context.
cluster="epsilon-smoke-${RANDOM}-${RANDOM}"
config="$(mktemp)"
kind="${KIND:-kind}"
kubectl="${KUBECTL:-kubectl}"
helm="${HELM:-helm}"
image="${EPSILON_IMAGE:-epsilon:ci}"
k() { "$kubectl" --kubeconfig "$config" --request-timeout=10s "$@"; }
h() { "$helm" --kubeconfig "$config" "$@"; }
cleanup() {
  result=$?
  if [ "$result" -ne 0 ]; then
    if [ -s "$config" ] && k get --raw=/healthz >/dev/null 2>&1; then
      k get pods,jobs,pvc -o wide || true
      k describe pods || true
      k logs -l app.kubernetes.io/name=epsilon --all-containers --tail=80 || true
    fi
    "$kind" export logs --name "$cluster" "work/kubernetes-failure-$cluster" || true
  fi
  "$kind" delete cluster --name "$cluster" >/dev/null 2>&1 || true
  rm -f "$config"
  exit "$result"
}
trap cleanup EXIT
kind_options=()
if [ -n "${KIND_CONFIG:-}" ]; then kind_options+=(--config "$KIND_CONFIG"); fi
"$kind" create cluster "${kind_options[@]}" --name "$cluster" --kubeconfig "$config" --image kindest/node:v1.35.0 --wait 120s
"$kind" load docker-image "$image" --name "$cluster"
k apply -f - <<'YAML'
apiVersion: v1
kind: PersistentVolumeClaim
metadata: { name: postgres }
spec:
  accessModes: [ReadWriteOnce]
  resources: { requests: { storage: 1Gi } }
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: postgres }
spec:
  replicas: 1
  selector: { matchLabels: { app: postgres } }
  template:
    metadata: { labels: { app: postgres } }
    spec:
      volumes:
        - name: database
          persistentVolumeClaim: { claimName: postgres }
      containers:
        - name: postgres
          image: postgres:17-alpine
          volumeMounts:
            - { name: database, mountPath: /var/lib/postgresql/data }
          env:
            - { name: PGDATA, value: /var/lib/postgresql/data/pgdata }
            - { name: POSTGRES_USER, value: church }
            - { name: POSTGRES_PASSWORD, value: isolated-kubernetes-test }
            - { name: POSTGRES_DB, value: church }
          readinessProbe:
            exec: { command: [pg_isready, -U, church] }
            periodSeconds: 2
          ports: [{ containerPort: 5432 }]
---
apiVersion: v1
kind: Service
metadata: { name: postgres }
spec:
  selector: { app: postgres }
  ports: [{ port: 5432 }]
YAML
k create secret generic database --from-literal=DATABASE_URL=postgres://church:isolated-kubernetes-test@postgres:5432/church
k create secret generic bootstrap --from-literal=name=kubernetes-smoke --from-literal=password=isolated-bootstrap-password
k rollout status deployment/postgres --timeout=120s
settings=(--set database.existingSecret=database --set bootstrap.existingSecret=bootstrap --set "image.repository=${image%:*}" --set "image.tag=${image##*:}" --set security.cookieSecure=false)
h upgrade --install church charts/epsilon "${settings[@]}" --wait --timeout 180s
pod="$(k get pods -l app.kubernetes.io/instance=church -o jsonpath='{.items[0].metadata.name}')"
test "$(k exec "$pod" -- id -u)" != 0
# Root filesystem is immutable, media and temporary paths remain writable.
k exec "$pod" -- node -e 'const fs=require("node:fs"),a=require("node:assert/strict");a.throws(()=>fs.writeFileSync("/app/forbidden","x"));fs.writeFileSync("/tmp/writable","x");'
k exec -i "$pod" -- env SMOKE_BASE_URL=http://127.0.0.1:3001 SMOKE_STATE_FILE=/app/data/media/.kubernetes-smoke-state.json SMOKE_ADMIN_PASSWORD=isolated-bootstrap-password node --input-type=module < scripts/smoke-container.mjs
# A failing pre-upgrade migration must leave the existing Deployment serving.
revision="$(k get deployment church-epsilon -o jsonpath='{.metadata.annotations.deployment\.kubernetes\.io/revision}')"
k create secret generic invalid-database --from-literal=DATABASE_URL=postgres://church:wrong@postgres:5432/church
if h upgrade church charts/epsilon "${settings[@]}" --set database.existingSecret=invalid-database --wait --timeout 20s; then
  echo 'Invalid migration unexpectedly succeeded' >&2; exit 1
fi
test "$(k get deployment church-epsilon -o jsonpath='{.metadata.annotations.deployment\.kubernetes\.io/revision}')" = "$revision"
k exec "$pod" -- node -e 'fetch("http://127.0.0.1:3001/api/ready").then(r=>process.exit(r.status===200?0:1))'
h upgrade church charts/epsilon "${settings[@]}" --wait --timeout 180s
# Database failure changes readiness, never liveness; recover without a pod restart.
k scale deployment/postgres --replicas=0
k wait --for=delete pod -l app=postgres --timeout=60s
k exec "$pod" -- node --input-type=module -e 'import assert from "node:assert/strict"; assert.equal((await fetch("http://127.0.0.1:3001/api/ready")).status,503);assert.equal((await fetch("http://127.0.0.1:3001/api/health")).status,200);'
k scale deployment/postgres --replicas=1
k rollout status deployment/postgres --timeout=120s
# Terminate PID 1 as Kubernetes does, checking the drain window before replacement.
k exec "$pod" -- node --input-type=module -e 'import assert from "node:assert/strict"; process.kill(1,"SIGTERM");await new Promise(r=>setTimeout(r,200));assert.equal((await fetch("http://127.0.0.1:3001/api/ready")).status,503);assert.equal((await fetch("http://127.0.0.1:3001/api/health")).status,200);'
# A container restart preserves the PVC. Wait for the restart before probing.
for attempt in {1..60}; do
  restarts="$(k get pod "$pod" -o jsonpath='{.status.containerStatuses[0].restartCount}')"
  if [ "$restarts" -gt 0 ]; then break; fi
  sleep 1
done
test "$restarts" -gt 0
k wait --for=condition=Ready "pod/$pod" --timeout=120s
k exec -i "$pod" -- env SMOKE_BASE_URL=http://127.0.0.1:3001 SMOKE_STATE_FILE=/app/data/media/.kubernetes-smoke-state.json node --input-type=module - --verify < scripts/smoke-container.mjs
# Also replace the entire pod to check PVC attachment and bootstrap idempotency.
k delete pod "$pod" --wait=true
k rollout status deployment/church-epsilon --timeout=120s
pod="$(k get pods -l app.kubernetes.io/instance=church -o jsonpath='{.items[0].metadata.name}')"
k exec -i "$pod" -- env SMOKE_BASE_URL=http://127.0.0.1:3001 SMOKE_STATE_FILE=/app/data/media/.kubernetes-smoke-state.json node --input-type=module - --verify < scripts/smoke-container.mjs
h uninstall church --wait
k get pvc church-epsilon >/dev/null
printf 'Kubernetes install, failed migration, upgrade, database outage, drain, restart, and retained media checks passed.\n'
