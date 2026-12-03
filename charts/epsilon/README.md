# Epsilon Helm chart

One independent church instance, one application replica, external PostgreSQL,
and persistent media. No PostgreSQL subchart, cloud control plane, or operator is required.

## Install

Build/publish the image from this branch before deploying these features. Pin its
immutable digest; an older image does not contain the security or bootstrap settings.
Override the image repository if your registry differs. The repository's image workflow
publishes under `ghcr.io/<owner>/<repository>`; historical installs may use `epsilon`.

Create a namespace and **existing** Secrets in it before running Helm:

```sh
kubectl create namespace church
# Source DATABASE_URL from a protected file, not shell history.
kubectl -n church create secret generic epsilon-database --from-env-file=database.env
kubectl -n church create secret generic epsilon-admin --from-literal=name=admin --from-file=password=./initial-password
helm upgrade --install church ./charts/epsilon --namespace church \
  --set database.existingSecret=epsilon-database \
  --set bootstrap.existingSecret=epsilon-admin \
  --set image.repository=ghcr.io/nguyer/epsilon \
  --set image.digest=sha256:YOUR_BUILT_IMAGE_DIGEST \
  --values church-values.yaml --wait --timeout 15m
```

`database.env` contains `DATABASE_URL=postgres://...` with properly URL-encoded
credentials. Use TLS according to your PostgreSQL provider's connection settings.
Migration connections must be direct or session pooled, **not transaction pooled**.
The role needs schema migration privileges; it does not need database-creation rights.
The initial password must contain 16–200 characters. Initialization is serialized with
interactive setup, skips if any account exists, never resets existing credentials, and
requires a password change at first login. Public registration is always disabled by
the chart. Remove bootstrap configuration and its Secret after confirming login.
If bootstrap is omitted, use the same CLI in a controlled Job before giving users access.

Example `church-values.yaml`:

```yaml
ingress:
  enabled: true
  className: nginx
  host: church.example.org
  tls:
    - secretName: church-tls
      hosts: [church.example.org]
security:
  cookieSecure: true
  trustedProxies: "10.42.1.10/32"
media:
  size: 50Gi
```

Configure your ingress controller for WebSockets, upload size limits, and long-running
media transfers. Restrict direct application access and set `trustedProxies` only to
the ingress proxy addresses; proxies must sanitize forwarded headers. Secure cookies
are independent of forwarded headers and require HTTPS. For local HTTP testing only,
set `security.cookieSecure=false`.

## Migration ordering and upgrades

Helm pre-install/pre-upgrade Jobs run migrations, then optional administrator bootstrap,
and block deployment on failure. Both Jobs use the existing database Secret and the
exact application image; they do not depend on chart-created resources or media PVCs.
Failed Jobs remain available for diagnosis; successful Jobs are deleted. Image pull
Secrets must also preexist. Plain `helm template | kubectl apply` does **not** execute
Helm hook ordering; use Helm or explicitly run/wait for Jobs before applying workloads.

**Recreate does not stop the old application before pre-upgrade hooks.** Migrations
must be backward compatible while the previous image is running. For incompatible
schema changes, schedule downtime, stop writes/scale the application to zero, take a
consistent database+media backup, then upgrade. Helm rollback does not reverse schema
changes. Do not run concurrent release operations. Failed upgrades may already have
applied migrations; diagnose them before retrying or rolling back the image.

## Persistence and security

The chart creates a retained ReadWriteOnce PVC (or uses `media.existingClaim`), runs as
UID/GID 1000, drops capabilities, disables service-account tokens, uses a read-only
root filesystem, and bounds `/tmp` with an emptyDir. Your CSI driver must support
fsGroup ownership. Existing claims must permit UID/GID 1000 to write. Set storageClass
to null for the cluster default or an empty string to disable dynamic class selection.
The PVC survives uninstall by default; review retained volumes before reinstalling
the same release name. Explicitly clean up failed hook Jobs and retained claims when
decommissioning, after verifying backups. Resource requests/limits are starting values;
measure them with your largest media files. `/tmp` must fit concurrent upload and video
processing files. No autoscaler or multi-replica deployment is supported.

Liveness/startup use `/api/health`; readiness uses unauthenticated database-backed
`/api/ready`. Readiness does not verify object storage or schema compatibility. Restrict
database and storage network access with policies appropriate to your cluster. The chart
does not guess ingress, DNS, PostgreSQL, or S3 network ranges for you.

## Validate

```sh
helm lint charts/epsilon --set database.existingSecret=test
node scripts/test-helm.mjs
```

After install, confirm hook logs, PVC binding, readiness, HTTPS login/password change,
media upload/range download, video thumbnails, and persistence across a Pod restart.
Back up PostgreSQL and canonical media together; PVC retention is not a backup.

## Optional S3 and quotas

```yaml
storage:
  driver: s3
  existingSecret: epsilon-s3
  quotaBytes: "53687091200"
  s3:
    endpoint: https://objects.example.org
    region: us-east-1
    bucket: church-media
    prefix: church-a/
    forcePathStyle: true
```

The existing Secret must contain `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`.
Use a private bucket and least-privilege GetObject/PutObject/DeleteObject permissions
for this church's prefix. Public object URLs are not used. The PVC remains necessary
for the regenerable thumbnail cache; uploads and processing also need `/tmp` capacity.
Do not switch an existing installation's storage driver until its canonical files have
been copied and verified with the same keys. See [storage operations](../../docs/storage-operations.md).
