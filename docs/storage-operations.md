# Storage and hosted operation

## Configuration

Compose and local development continue using filesystem storage and interactive
first-account setup by default. Existing media keys and directories are unchanged.
These settings are also available directly as environment variables:

| Setting                                    | Default                 | Meaning                                                                                                                                                                                  |
| ------------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EPSILON_CHURCH_NAME`                      | empty                   | Initial church name (up to 120 characters). Set Helm value `churchName` or pass this variable to the app. Startup preserves any name changed or cleared in System settings → Appearance. |
| `DATABASE_POOL_MAX`                        | `10`                    | Positive integer maximum connections per process                                                                                                                                         |
| `COOKIE_SECURE`                            | `false`                 | Require HTTPS cookies; set true for hosted deployments                                                                                                                                   |
| `TRUSTED_PROXIES`                          | empty                   | Explicit comma-separated proxy IPs/CIDRs; forwarded headers otherwise ignored                                                                                                            |
| `DISABLE_PUBLIC_REGISTRATION`              | `false`                 | Disable both first-account registration routes                                                                                                                                           |
| `MEDIA_STORAGE_DRIVER`                     | `filesystem`            | `filesystem` or `s3`                                                                                                                                                                     |
| `MEDIA_DIR`                                | existing server default | Canonical filesystem media and local thumbnail cache                                                                                                                                     |
| `MEDIA_QUOTA_BYTES`                        | unset                   | Positive safe integer logical quota for all original media, including Trash                                                                                                              |
| `S3_BUCKET`, `S3_REGION`                   | required for S3         | Existing private bucket and region                                                                                                                                                       |
| `S3_ENDPOINT`                              | AWS SDK default         | Optional S3-compatible HTTPS endpoint                                                                                                                                                    |
| `S3_PREFIX`                                | empty                   | Optional safe prefix ending in `/`, e.g. `church-a/`                                                                                                                                     |
| `S3_FORCE_PATH_STYLE`                      | `false`                 | Enable path-style addressing for compatible providers                                                                                                                                    |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | SDK credential chain    | Supply together; use scoped credentials                                                                                                                                                  |
| `S3_SESSION_TOKEN`                         | unset                   | Optional session token with explicit temporary credentials                                                                                                                               |
| `SHUTDOWN_DELAY_MS`                        | `0`                     | Drain window before closing connections; Helm defaults to 5000                                                                                                                           |
| `SHUTDOWN_TIMEOUT_MS`                      | `25000`                 | Maximum close duration after drain                                                                                                                                                       |

Boolean settings accept only `true` or `false`. S3 objects remain private; application
authorization and existing public presentation routes continue handling access. Range
downloads stream through the API. Uploads stage locally for format validation, SVG
sanitization and metadata extraction before publication. FFmpeg downloads originals
to bounded local processing storage, with two thumbnail jobs at a time. Thumbnails
remain regenerable files under `MEDIA_DIR/thumbnails`; they are not canonical backups.
Set `/tmp` capacity for concurrent uploads plus processing your largest videos.

**System settings → Data Management → Data usage** shows the original file sizes
for Media, tracks and stems, pads, song PDFs, and Bible translations. Epsilon
aggregates stored byte counts in PostgreSQL on demand. It does not scan the
filesystem, list S3 objects, or poll for changes. Trash counts until permanent deletion.

Set `MEDIA_QUOTA_BYTES` to a positive integer (for example, `100000000000` for 100 GB)
and recreate the app container to enforce a global quota. The Media sidebar then
shows used and remaining space to users with Media access. Without a quota the
sidebar omits the meter and the admin bar shows relative proportions only.

The quota serializes upload accounting and insertion, rejecting excess with HTTP 413.
Only admins can read the category breakdown. The quota excludes database storage
(including logos, profile photos and album art), thumbnails, staging files,
S3 versions and unreferenced objects. Set provider limits and
monitor physical usage separately. Failed cleanup or process crashes can leave
unreferenced objects; reconcile them against a stopped instance's inventory before
deleting anything. Failed permanent deletion retains the existing durable retry queue.

## Administrator initialization

Hosted deployments must disable public registration before opening ingress. Initialize
through the Helm bootstrap hook or run the following inside the application image
with a mounted Secret file and DATABASE_URL configured:

```sh
BOOTSTRAP_ADMIN_NAME=admin BOOTSTRAP_ADMIN_PASSWORD_FILE=/run/secrets/password \
  node dist/bootstrap-admin.js
```

Password files may have one trailing line ending. Use 16–200 characters. The command
skips any existing installation, does not reset passwords or elevate users, and requires
a first-login password change. It logs only the initialization outcome. Remove the
Secret afterward. Keep `COOKIE_SECURE=true` for HTTPS, regardless of proxy headers.

## Moving canonical media

Stop writes and back up PostgreSQL and media first. Preserve resource storage keys at
the root and projection keys as `projection/<asset UUID>`. Copy originals into the
chosen S3 bucket/prefix (or filesystem directory), including Trash. Verify sizes and
checksums before changing the driver. Rebuild thumbnails as needed. Switching the
driver does not copy data automatically, and there is no dual-write mode. Test upload,
download, byte ranges, thumbnails, and permanent deletion before reopening access.

## Backup and recovery

`backup.ts` retains the v1 provider integration interface. `backup-cli.ts` implements
portable v2 artifacts: a custom-format PostgreSQL dump plus canonical media (including
Trash), with SHA-256 checksums, byte counts and the application image identity. Photos
and arrangement artwork are PostgreSQL binary data and are included in the dump.
Thumbnails and temporary files are excluded. The manifest is written after the media;
failed backups retain an `INCOMPLETE` marker and are refused by verification/restore.
Checksums detect damage; protect the manifest against tampering separately.

**Stop all application writers and wait for shutdown before create or restore.** The
`--quiesced` flag is your explicit assertion of this condition; the tool cannot stop other
processes or revoke their credentials. Capture uses an exported repeatable-read database
snapshot shared with `pg_dump`; quiescence also makes the media match that snapshot.
Never back up an actively written filesystem/S3 prefix with this command.

Build the optional recovery image (PostgreSQL 17 clients; the normal image remains small):

```sh
docker build --target backup-tools -t epsilon:backup-tools .
```

Run this as a controlled Job or one-off container with a protected env file containing
`DATABASE_URL`, `MEDIA_DIR` and storage settings, a mounted source media volume when using
filesystem storage, and a writable backup parent directory. The image runs as UID/GID
1000; mounted paths must grant the needed access. Use an **absolute, new** artifact path.
For example, with writers stopped and your mounts/network supplied by the operator:

```sh
# Filesystem example; use a protected env file and your actual Docker volume/network.
docker run --rm --network YOUR_DATABASE_NETWORK --env-file backup.env \
  -e MEDIA_DIR=/media -e APPLICATION_IMAGE=ghcr.io/nguyer/epsilon@sha256:YOUR_DIGEST \
  --mount type=volume,src=YOUR_MEDIA_VOLUME,dst=/media,readonly \
  --mount type=bind,src=/absolute/protected/backups,dst=/backup \
  epsilon:backup-tools create /backup/church-2026-12-08 --quiesced
```

The tool never overwrites an existing artifact directory. Keep sufficient space for the
full dump and originals. The PostgreSQL client must support your server version (17 or
older for this image), and backup/restore URLs support TCP PostgreSQL with optional
`sslmode`. Additional libpq TLS settings can be supplied through standard `PGSSL*`
environment variables. Credentials stay out of command arguments. Database roles and
privileges are managed externally; restore uses `--no-owner --no-privileges` so the restore
role owns the recovered objects. This is a single application database backup, not a
cluster/roles backup. Install required extensions on the target server first.

Verification needs only the artifact mount, without database/media credentials:

```sh
docker run --rm --mount type=bind,src=/absolute/protected/backups,dst=/backup,readonly \
  epsilon:backup-tools verify /backup/church-2026-12-08
```

Restore uses the same command shape with `restore PATH --quiesced`, the target database
URL, and a new empty writable media directory or S3 prefix. It verifies every hash and
rejects symlinks before checking the target. A fresh empty database and empty media
location are mandatory. S3 restore additionally requires prefix-scoped `s3:ListBucket`;
normal runtime GetObject/PutObject/DeleteObject permissions are unchanged. Do not allow
other writers during recovery. Media uploads precede a transactional `pg_restore`.
If any operation fails, leave traffic stopped and discard/reprovision the **new target**
before retrying; partial media may remain. The tool does not drop databases or delete
existing objects automatically.

Store encrypted backup copies off the instance with retention and access policies
appropriate to the church. Scheduling, encryption, remote artifact upload and retention
remain infrastructure responsibilities. Test recovery in an isolated namespace using the
recorded application image. Verify readiness, HTTPS authentication, binary data, media,
permissions and migration compatibility before routing traffic. Never assume Helm
rollback reverses migrations or that a retained PVC constitutes a backup.

## Operational visibility and capacity

Admin-only `GET /api/operations` returns process uptime/memory, draining status, active
and completed request counts, failed/aborted counts, and mean/max request duration.
It is uncached, excludes probe/operations traffic and resets on process restart. It is
an operational diagnostic, not durable telemetry. Collect it through authenticated
monitoring and combine it with PostgreSQL, CPU, disk/S3 and ingress metrics.

To compare a disposable prototype under a realistic dataset, use a nonmutating API URL:

```sh
CAPACITY_CONCURRENCY=5 CAPACITY_SECONDS=30 \
  node scripts/measure-capacity.mjs https://test-church.example.org/api/songs
```

Supply `CAPACITY_TOKEN` through a protected environment, never a command-line argument.
The script reports throughput, errors, p50/p95/max latency and before/after operations
snapshots (when the token is an administrator). It issues authenticated GETs, follows no
redirects, has bounded concurrency/duration and exits nonzero on any request failure.
It caps measurements at 100,000 requests. Run representative media/WebSocket workloads
separately; this measures one endpoint, not the number of churches a server can host.
Do not run load tests against a church's live service.

External provisioning, billing, distributed replication and private management code
remain outside Epsilon.
