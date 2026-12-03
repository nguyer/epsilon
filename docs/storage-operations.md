# Storage and hosted operation

## Configuration

Compose and local development continue using filesystem storage and interactive
first-account setup by default. Existing media keys and directories are unchanged.
These settings are also available directly as environment variables:

| Setting                                    | Default                 | Meaning                                                                       |
| ------------------------------------------ | ----------------------- | ----------------------------------------------------------------------------- |
| `DATABASE_POOL_MAX`                        | `10`                    | Positive integer maximum connections per process                              |
| `COOKIE_SECURE`                            | `false`                 | Require HTTPS cookies; set true for hosted deployments                        |
| `TRUSTED_PROXIES`                          | empty                   | Explicit comma-separated proxy IPs/CIDRs; forwarded headers otherwise ignored |
| `DISABLE_PUBLIC_REGISTRATION`              | `false`                 | Disable both first-account registration routes                                |
| `MEDIA_STORAGE_DRIVER`                     | `filesystem`            | `filesystem` or `s3`                                                          |
| `MEDIA_DIR`                                | existing server default | Canonical filesystem media and local thumbnail cache                          |
| `MEDIA_QUOTA_BYTES`                        | unset                   | Positive safe integer logical quota for all original media, including Trash   |
| `S3_BUCKET`, `S3_REGION`                   | required for S3         | Existing private bucket and region                                            |
| `S3_ENDPOINT`                              | AWS SDK default         | Optional S3-compatible HTTPS endpoint                                         |
| `S3_PREFIX`                                | empty                   | Optional safe prefix ending in `/`, e.g. `church-a/`                          |
| `S3_FORCE_PATH_STYLE`                      | `false`                 | Enable path-style addressing for compatible providers                         |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | SDK credential chain    | Supply together; use scoped credentials                                       |

Boolean settings accept only `true` or `false`. S3 objects remain private; application
authorization and existing public presentation routes continue handling access. Range
downloads stream through the API. Uploads stage locally for format validation, SVG
sanitization and metadata extraction before publication. FFmpeg downloads originals
to bounded local processing storage, with two thumbnail jobs at a time. Thumbnails
remain regenerable files under `MEDIA_DIR/thumbnails`; they are not canonical backups.
Set `/tmp` capacity for concurrent uploads plus processing your largest videos.

The quota serializes accounting and row insertion across both upload paths, rejects
excess with HTTP 413, and exposes Admin-only `GET /api/media/storage`. It counts database
bytes, including soft-deleted originals. It excludes thumbnails, staging files, S3
versions, and unreferenced files; permanent deletion frees logical quota. This is an
application quota, not a physical disk/object-store limit. Set provider limits and
monitor physical usage separately. Failed cleanup or process crashes can leave
unreferenced objects; reconcile them against a stopped instance's inventory before
deleting anything. Failed permanent deletion retains the existing durable retry queue.

## Administrator initialization

Hosted deployments must disable public registration before opening ingress. Initialize
through the Helm bootstrap hook or run the following inside the application image
with a mounted Secret file and DATABASE_URL configured:

```sh
BOOTSTRAP_ADMIN_NAME=admin BOOTSTRAP_ADMIN_PASSWORD_FILE=/run/secrets/password \
  node --import tsx apps/api/src/bootstrap-admin.ts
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

## Backup integration contract

`apps/api/src/backup.ts` defines a versioned validated manifest, canonical media inventory,
size verification, and a provider-independent `BackupProvider` contract. A provider must
capture and restore PostgreSQL and original media together. This is an integration
boundary; **no backup scheduler, archive provider, or database restore command is
implemented**. Size verification is a preflight check, not checksum integrity validation.

To build a consistent backup, stop writes and wait for uploads/thumbnail jobs to drain;
capture a PostgreSQL dump and every canonical key from `mediaInventory`; verify hashes;
record the database artifact reference and exact application image in the manifest.
Include files in Trash. Retain the database schema migration journal. Exclude temporary
files and regenerable thumbnails. Store encrypted copies off the instance with retention
and access policies appropriate to the church. Verify recovery in an isolated namespace.

Restore to a fresh database and media location with the matching image. Validate manifest
paths, sizes and hashes; restore database roles/permissions and media; run the expected
migrations only after checking version compatibility. Verify readiness, authentication,
media and permissions before routing traffic. Never assume Helm rollback reverses SQL
migrations or that a retained PVC constitutes a backup. External provisioning, billing,
distributed replication and private management code remain outside Epsilon.
