# Docker images and Compose deployment

GitHub Actions builds the application and publishes it to `ghcr.io/nguyer/epsilon`. Registry access depends on package visibility. Log in to GHCR if your image requires authentication. No music, local database, `.env` files, or uploaded media are included in the build context.

## When images are built

The **Checks** workflow runs on pushes, pull requests, and manual **Run workflow** requests. Before publication it runs formatting, migrations twice (checking repeatability), type checks, the full test suite, and a Docker Compose smoke test. That test starts a fresh database, runs migrations from the application image, verifies authentication, creates a song, uploads audio, reads a byte range, restarts the app, and confirms that the database and media survived. It also checks the runtime is not root. Test containers and volumes use a unique project and are removed afterward.

The frontend is built once in the checks job and reused by both native container
builds. AMD64 and ARM64 each run the full Compose container smoke test on their own
architecture. Both paths verify compiled migrations, administrator initialization,
authentication, media persistence, and the absence of development tools.

For publishing events, architecture builds push uniquely named `candidate-...` images
to GHCR, then pull and test their exact digests. These candidates are not release tags
and may fail validation. Only after both architectures and all checks pass does the
publication job combine the tested digests into the release manifest. It does not
rebuild the application. Candidates retain build provenance and remain in the registry
for diagnosis; remove obsolete candidate tags through package retention housekeeping.
Pull requests and ordinary branch pushes build and test locally without publishing.
The publisher uses the automatic `GITHUB_TOKEN`; no registry password is required.
Native ARM builds require access to GitHub's `ubuntu-24.04-arm` runner.

| Event                                         | Published tags                                                             |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| Push to `main`                                | `edge`, `main`, `sha-<full commit SHA>`                                    |
| Push a `v...` version tag                     | The tag, a parsed version tag when applicable, and `sha-<full commit SHA>` |
| Run workflow manually                         | Branch/tag and commit tags; also `edge` when run on `main`                 |
| Pull request or ordinary non-main branch push | Build and smoke test only; nothing is published                            |

There is deliberately no `latest` tag yet. Use `edge` to follow tested main builds, or pin a `sha-...` tag/image digest when comparing a particular build. The publish job writes the exact digest and tags to its Actions summary. A commit tag describes the source commit; a manual rebuild can still pick up a newer Node base image, so a digest is the strictest pin.

See [GitHub Actions](https://github.com/nguyer/epsilon/actions) for publication results and image digests.

## Start an installation from published images

Copy `compose.images.yaml` and `.env.images.example` to the test machine, or use them from a checkout. The Compose file uses the project name `epsilon-preview`, keeping its volumes separate from the development stack.

```sh
cp .env.images.example .env.images
```

Edit `.env.images`. Replace `POSTGRES_PASSWORD` with a long alphanumeric/hex password (for example, generate one with `openssl rand -hex 24`). The password is embedded in a database URL, so reserved URL characters need encoding. Choose the image tag, host port, and bind address. The example uses port **3005**, leaving the existing development ports available; it binds only to the host by default. Set `EPSILON_BIND_ADDRESS=0.0.0.0` to connect from devices on the host's network.

For a private image, authenticate Docker to GHCR:

```sh
docker login ghcr.io -u "$GITHUB_USERNAME"
```

At the password prompt use a GitHub **personal access token (classic)** with `read:packages`, from an account allowed to read this package. Public images can be pulled anonymously. The publisher's workflow token is only for Actions; do not copy it to the server. See [GitHub's registry authentication instructions](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-with-a-personal-access-token-classic).

```sh
docker compose --env-file .env.images -f compose.images.yaml pull
docker compose --env-file .env.images -f compose.images.yaml up -d --wait
```

Open `http://localhost:3005` (or the configured host/port). Create the first Admin account. A new Compose project starts with empty database and media volumes. The database is only reachable by the Compose services; it is not published on the host. PostgreSQL must be healthy, then the migration container must exit successfully, before the app starts. App health is checked using `/api/health`; the smoke test additionally checks the database-backed authentication routes.

Both migration and application containers use exactly the same `EPSILON_IMAGE`. The app runs as the unprivileged `node` user. Named volumes `postgres_data` and `media_data` preserve the database and uploaded files.

## Update an installation

Back up the database and media together before upgrading to a build that may include migrations. Update `EPSILON_IMAGE` in `.env.images` if pinning a version, then:

```sh
docker compose --env-file .env.images -f compose.images.yaml pull
docker compose --env-file .env.images -f compose.images.yaml up -d --wait
docker compose --env-file .env.images -f compose.images.yaml logs --tail=100 migrate app
```

Compose recreates services whose image changed, so the new migration container runs before the new app. Drizzle only applies pending migrations. Pulling a moving `edge` tag does not deploy it until `up` recreates the app. Restarting an existing container alone does not install a newly pulled image.

```sh
# Stop the test installation, preserving its volumes.
docker compose --env-file .env.images -f compose.images.yaml down
```

Do not add `--volumes`/`-v` unless you intend to delete that installation's data. An older app image is not necessarily compatible with a newer schema; use the corresponding backup when rolling back an incompatible database change. This setup does not automatically update any running installation when GitHub publishes an image.

## Health checks and idle activity

Both Compose files default to 60-second database and app checks. Set
`DB_HEALTHCHECK_INTERVAL` and `APP_HEALTHCHECK_INTERVAL` to tune the intervals.
Successful application health checks are quiet by default. Enable
`LOG_HEALTH_CHECKS=true` for successful probe logging. The interval and logging
settings are independent. Apply environment or Compose changes with
`docker compose up -d` so Compose can recreate the changed containers.

The app’s `/api/health` endpoint measures liveness. For database-aware readiness,
use `/api/ready`. See [storage and hosted operations](storage-operations.md)
for backup, recovery, and deployment configuration.

## Reproduce the container smoke test locally

```sh
docker build -t epsilon:ci .
EPSILON_IMAGE=epsilon:ci bash scripts/smoke-compose.sh
```

The helper requires Bash, Node, Docker, and Compose with `--wait` support. Set `DOCKER_BIN` if Docker is installed outside your PATH. The helper always creates its own uniquely named test project and removes only that project's containers/volumes. It does not use or wipe the development database.

## Production packaging and build performance

The runtime image contains compiled API/administrator/migration entrypoints,
production Node dependencies, built frontend assets, Drizzle migration SQL and its
journal, and FFmpeg. It does not need TypeScript, tsx, Vite, Turbo, or drizzle-kit.
Development commands still use source TypeScript. Container commands are now:

```sh
node dist/server.js
node dist/migrate.js
node dist/bootstrap-admin.js
```

The image entrypoint translates the previous Compose commands (`node --import tsx`
with the known server, migration, or bootstrap source path) to compiled entrypoints.
Existing Compose deployments can therefore upgrade without installing a TypeScript
loader. Kubernetes `command` overrides the image entrypoint, so use the matching chart
revision. Migration SQL and its journal remain in the same image as the API.

`pnpm build` produces the frontend and compiled backend. CI runs typechecking once,
then uses `pnpm build:web` and `pnpm build:runtime` without repeating the same checks.
Source tests no longer invoke dependency typechecking as an implicit prerequisite;
`pnpm typecheck` remains a separate required CI gate.

The Dockerfile installs frontend and API dependency graphs separately, so a frontend
change does not invalidate the backend compilation layer. Production installation
uses an importer derived from the API manifest and the original lockfile's package
snapshots/integrity hashes, with a frozen offline install. Bundled workspace code
does not need workspace symlinks in the final image. New external runtime imports
must be declared in the API's production dependencies; the build checks this.

A standalone `docker build .` still builds all required assets. To reproduce CI's
frontend reuse path:

```sh
pnpm build:web
mkdir -p work/web-assets/web
cp -a apps/admin/dist/. work/web-assets/web/
docker build --build-arg WEB_SOURCE=web-assets \
  --build-context web-assets=./work/web-assets -t epsilon:ci .
```

BuildKit caches are separate for each architecture. Dependency cache mounts improve
local rebuilds; GitHub's layer cache does not persist cache-mount contents by default.
When CI restores the dependency layer but not its cache mount, the frozen production
install must still work; see the artifact preparation described in the Dockerfile.
Container jobs record uncompressed image sizes in their Actions summaries. Build
durations are available in the Buildx summary. Compare cold and warm builds separately.

## Assignment notifications

Push notifications are optional. Generate a VAPID key pair once for the instance. From a source checkout run `pnpm --filter @church/api exec web-push generate-vapid-keys`. With a published image that includes push support, you can generate keys with:

```sh
docker run --rm --entrypoint node ghcr.io/nguyer/epsilon:edge --input-type=module \
  -e 'import webPush from "web-push"; console.log(webPush.generateVAPIDKeys())'
```

Set `WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY`, and `WEB_PUSH_SUBJECT` (a real contact address such as `mailto:admin@example.org`) in the Compose environment file before starting the app. Keep the private key with your deployment secrets and use the same pair on every replica. The app needs outbound HTTPS to browser push providers, including `*.push.apple.com` for Apple devices.

Users opt in per device under **My Account → Notifications** on the secure URL they normally use. On iOS and iPadOS, open εpsilon from its Home Screen icon. Manual role assignments queue an invitation when that person has an enabled device. For assignments copied from a template, use the button under **People and roles** to send invitations. The same button sends reminders to unconfirmed recipients.
