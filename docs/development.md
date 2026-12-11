# Local development

Use Node.js 22 or later. The repository’s `.nvmrc` selects Node 24, and `package.json` pins pnpm. Install Docker with Compose for PostgreSQL and install FFmpeg on the API host for thumbnail generation, image processing, and media integration tests.

From the repository root:

```sh
nvm use
pnpm install --frozen-lockfile
cp .env.example .env
# Use the same PostgreSQL password in POSTGRES_PASSWORD and DATABASE_URL.
docker compose up -d --wait db
set -a
. ./.env
set +a
pnpm db:migrate
pnpm dev
```

Open [localhost:5173](http://localhost:5173). Vite proxies API requests and WebSockets to port 3001. The shell loads `.env` before launching the backend. When using the example configuration, the source API resolves `MEDIA_DIR` relative to `apps/api`, so uploads land in the repository’s ignored `data/media` directory. The containerized app uses a separate named media volume.

## Checks and builds

```sh
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
```

Database integration tests require `TEST_DATABASE_URL` pointing to a migrated test database. Prefer a disposable database and make FFmpeg available on `PATH`. Run `DATABASE_URL="$TEST_DATABASE_URL" pnpm db:migrate` before the test suite.

`pnpm build` builds the frontend and compiled API entrypoints. For the image build and container smoke test, see [Docker images](docker-images.md). To validate Helm packaging and the application lifecycle, see the [chart documentation](../charts/epsilon/README.md).

## Database changes

Update `packages/database/src/schema.ts` and run `pnpm db:generate`. Review the generated SQL and commit it with the Drizzle journal and snapshot. Apply it with `pnpm db:migrate`. Add migrations for new changes so existing installations keep a reproducible upgrade path. Back up both PostgreSQL and canonical media before migrating a deployed instance. See [backup and recovery](storage-operations.md#backup-and-recovery).

## Browser and hardware testing

- **Offline.** Serve a production build over trusted HTTPS, or use localhost for desktop testing. On the target device, open the installed app, sign in, and prepare a service while connected. Close it, disconnect, and reopen. Verify ChordPro and PDF navigation in Charts and the controller, audience view, and confidence monitor in Slides. Download audio separately to test offline multitrack playback.
- **Audio rendering.** Open `/test/audio-render.html` on the Vite server and run the checks. The fixture compares streamed and uninterrupted playback through `OfflineAudioContext`, including fractional seeks and sample-rate conversion. Test real-time glitches and USB routing on the actual browser and interface.
- **USB routing.** Browser-reported output capacity determines which channels are available. In Charts, use the reconnect control by the master fader if the browser misses an interface change. Verify the backing pair, click, and guide on the mixer before a service.
- **Pedals.** Test Bluetooth keyboard mode in Charts under **Settings → Foot pedals**. Charts has a compatibility mode for iPad keyboards that need a focused input. MIDI mode requires a secure context, browser Web MIDI support, and permission.

## Localization

English and Spanish strings live in `packages/i18n/src`. The server default is set in System settings. An account can override it in My Account. Store new interface text in both catalogs and use placeholders for dynamic values. Keep user-authored names, chart content, and lyrics in the language provided by the user.
