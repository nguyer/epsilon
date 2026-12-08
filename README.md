# Church worship platform

A self-hosted, single-church modular monolith. Includes a persistent music library with songs, arrangements, keys, lyrics, editable text chord charts, PDF/audio uploads, recoverable resource trash, and a first synchronized rehearsal mixer.

## Requirements

- WSL Ubuntu 24.04, Node 22+ (Node 24 is installed under `~/.nvm/versions/node/v24.13.0` on this machine), pnpm 10.15.1.
- Docker with Compose and permission to access its socket.

For automatic GitHub Container Registry builds and a separate Compose installation using published images, see [Testing published Docker images](docs/docker-images.md).

## Run the complete application

From `/home/nguyer/Code/church-app-ecosystem`:

```sh
cp .env.example .env
docker compose up --build -d
```

Open http://localhost:3001. Compose waits for PostgreSQL, applies versioned migrations once, then starts the API serving the built frontend. No seed data is installed automatically; add a song, save it, add an arrangement, then upload resources. This machine currently contains one clearly named browser smoke-test song from verification. Data survives container restarts in `postgres_data` and `media_data` volumes. `docker compose down` preserves them; **do not use `down -v` unless intentionally deleting all data**.

This is a local development milestone with shared sign-in and app permissions. Keep it on a trusted network; TLS and operational hardening are still needed before internet deployment. Change the default database password before deployment; use a URL-safe password or encode it in database URLs. No commercial music is bundled; upload only resources your church is entitled to use.

## Develop

```sh
nvm use 24 # or put an installed Node 22+ on PATH
pnpm install --frozen-lockfile
docker compose up -d db
set -a; . ./.env; set +a
pnpm db:migrate
pnpm dev
```

Open http://localhost:5173. Vite proxies `/api` to port 3001. `MEDIA_DIR` is relative to the API working directory (`apps/api`), so the example stores files in the repository's ignored `data/media`. The root `.env` is loaded by the shell above; pnpm does not load it automatically. Local development and Compose use different media storage locations.

```sh
pnpm typecheck
pnpm build
pnpm test # input tests; database test explicitly skipped without TEST_DATABASE_URL
TEST_DATABASE_URL="$DATABASE_URL" pnpm test
```

Apply migrations before integration tests. Tests create their own uniquely identified song and temporary media directory and clean them up, without truncating other records. Use a dedicated test database when possible. The integration test checks validation, missing records, song/arrangement persistence, chart updates, stem uploads, invalid PDF rejection, PDF byte-for-byte download and application restart.

## Database changes

Edit `packages/database/src/schema.ts`, run `pnpm db:generate`, inspect and commit the generated SQL and metadata, then run `pnpm db:migrate`. Do not replace migrations already applied to an installation. The migrator records applied migrations in PostgreSQL. Take backups before schema changes. Back up PostgreSQL and the corresponding media volume together; restore both to preserve resource references.

## Code layout

- `apps/api`: Fastify composition root and `modules/library.ts`; one backend process.
- `apps/admin`: React/Vite responsive music library.
- `packages/database`: Drizzle schema, connection, generated SQL migrations and migrator.
- `packages/music-model`: shared input validation and frontend types.
- `docs/architecture.md`: boundaries and staged roadmap.

## Current limitations

Charts are editable text using optional bracket chord notation, without rendering, transposition, version history or automatic PDF conversion. Each arrangement currently has one reference/recorded key; represent a distinct recorded version as another arrangement until a recorded-variant model is introduced. Resources are attached to arrangements. Recording/ingestion tools, recorded stem groups, offset metadata and offline caching are future work.

Resource uploads stream to disk, one file per request, with limits of 1 GB for audio and 100 MB for PDFs. The song library can queue multiple stems. Allowed MIME types are PDF, WAV, MP3, FLAC, M4A and Ogg. PDF signatures are checked; audio codecs are checked by the browser when loading rehearsal, not during upload. Resource downloads support byte ranges. No permanent resource purge, resumable upload, malware scanning or orphan-file reconciliation yet. Storage uses opaque generated names and downloads use attachment headers. Failed database inserts remove the uploaded file; a process crash between filesystem and database writes can leave an orphan. The initial health endpoint is process liveness, not database readiness.

## Resource management and rehearsal

In an arrangement's Resources, edit a name and choose **Rename**. **Move to trash** hides the resource from downloads and rehearsal; expand **Trash** and choose **Restore** to bring it back. Files stay on disk, including in backups. There is no permanent purge yet. Migration `0001` adds a nullable `deleted_at` column; existing resources stay active without moving or rewriting their files.

Choose **Rehearse stems**, then **Load stems**. Every active stem must download and decode before playback is enabled. Failures identify the file and allow retry. Use **Play/Pause**, **Stop**, the position slider, master volume and individual volume/mute controls. Only one arrangement's player is open at once. Closing it, selecting another song, or changing its active stem list stops playback and releases audio memory. Renaming updates labels without interrupting playback. Personal mix settings save automatically to your account.

Stems must be exports from the same timeline, including leading silence. Sources start on one Web Audio clock, and pause/resume and seeking use a shared offset. Shorter files finish first. Codec support varies by browser; WAV or MP3 is a useful fallback. After loading, playback runs locally, but reloading the page requires the server. There is no persistent offline cache yet.

This is a rehearsal prototype with up to 32 stems. WAV stems use bounded-window streaming without a combined source-size limit. Compressed formats still load fully into memory with a 250 MB encoded limit and a 512 MB decoded budget (128 MB when mixed with streaming WAV). Compressed audio can expand substantially in memory. The master starts at 50%; summed stems can clip, so start low. No limiter, automatic alignment, time stretching, pitch shifting, looping, separate-device routing, or mobile lock-screen/live-performance guarantees yet.

## Browser playback and USB output-channel testing

The platform remains browser-based. Native Android playback and custom USB drivers are outside the current scope. Known limitation: Chrome and Edge on the user's tested Android phone exposed only two output channels, including after reconnecting the interface and restarting the browsers. The same phone/interface successfully played separately to stereo 1–2 and 3–4 in Audio Evolution Mobile using its custom USB driver. This confirms hardware capability through that driver, not multichannel availability to a browser. Treat Android browser playback as stereo rehearsal on that tested setup; do not promise additional channels on other Android devices without testing.

The user verified browser playback on an iPad Pro M5 with iPadOS 27.0.1 and a Zoom L6max: backing stems on stereo 1–2, click on mono 3 and guide on mono 4 were isolated correctly. Earlier desktop listening confirmed full-song synchronization and repeated seeking. XR18 playback has not been physically verified. Continue detecting channel availability at runtime rather than imposing an Android-specific hard limit or inventing unsupported outputs.

Connect the USB interface before **Load stems**. The player reports the output channels exposed by that browser and interface. Each stem has an **Output** selector: mono channel or stereo pair. For the desired four-channel layout, select backing stems → **Stereo 1–2**, click → **Mono 3**, guide → **Mono 4**. Pause before changing routing. Volume and mute remain independent of the chosen output, and all sources retain the same audio clock. Mono routing sums stereo audio to mono; stereo routing preserves left/right. The master controls every output. Personal mix settings save automatically for this arrangement.

### Personal multitrack preferences

Named device presets have been replaced. Songs assigns a part to each stem from
its filename on upload; existing stems are classified during migration. Change
the Part dropdown beside a stem to correct it. Unknown files remain Unassigned.
Use **Playback level adjustment (dB)** under an arrangement's **Multitrack stems**
tab to set a shared level for the selected key. This level applies in Charts and
Slides when they play that set of stems. Uploaded practice tracks play at their
own level.

In Charts, open Set list → Default audio outputs to save a default mono output or
stereo pair for each part. These defaults belong to the signed-in account and
are stored on the server. The mixer loads them automatically. Choosing an output
for a stem creates a personal override for that arrangement; choose Default to
remove the override. Stem mute/volume, personal master level, and master mute save
automatically per user and arrangement. New mixes start at 0 dB (80% of fader travel);
saved levels are preserved. The mixer scrolls horizontally with the Master strip
pinned on the right. Faders range from silence through -60 to +6 dB; tap a
readout to enter an exact dB value. Existing saved gains keep the same audible
level. Boosting above 0 dB can clip loud sources or summed outputs. Double-tap/click a
fader to reset to 0 dB. Live peak meters sit beside each fader; stem meters are
post-fader, while Master measures every routed output after the shared level
adjustment. Red indicates a peak at or above digital full scale. Meter analysis
runs only while the mixer is open. Unavailable saved routes play through Stereo 1–2 (or
Mono 1 on a mono-only device) without replacing the saved choice.

Songs users can set Playback level adjustment in dB on the arrangement. This is a
shared gain adjustment applied in addition to each user's mix, from -24 to +12 dB;
0 dB preserves the source level. It applies to stems and practice tracks. Charts
users cannot change this shared value or stem classifications. Legacy browser
preset data is left untouched, but is no longer used.

### No audio on the USB interface

The player requests an explicit music-playback audio session when the browser supports it, before creating or resuming its audio context. Other browsers retain their normal behavior. This is an iPad compatibility measure, not proof of successful physical USB output.

If the timer advances but the mixer receives no signal, stop playback and expand **Check USB audio outputs**. It shows audio-context state, sample rate and session type. Each **Test output N** button sends a quiet 440 Hz tone for less than half a second only to that USB channel, through the app's master volume. Keep mixer levels low and master above zero. Test tones are disabled during stem playback and are stopped when the player stops or closes. The tones do not depend on uploaded audio or stem mute/volume settings.

For the L6max, enable USB 1/2 and 3/4 and watch the corresponding channel 7/8 signal meters. If tones register but stems do not, check the app mix/routing and source files. If neither registers, investigate Safari/iPad USB audio routing and mixer setup before treating the channel selector as validated. Actual output still requires physical testing.

Tests cover rename/trash/restore across app reopening and scheduling across pause/resume/seek, stopping during audio unlock, cancelled loading and unsupported decoding. Controlled-clock tests do not measure acoustic output or device latency.

If Docker says permission denied on `/var/run/docker.sock`, fix Docker access with your system administrator or run the documented Compose commands through an account authorized to use Docker. Do not loosen socket permissions globally.

## Environment validation on this machine

The default shell selected Node 18, so checks used the installed Node 24 binary. The normal WSL account cannot access Docker's root-owned socket; Docker commands were run with `wsl -d Ubuntu-24.04 -u root -- /snap/bin/docker ...` from Windows, without changing permissions. PostgreSQL is healthy but the published loopback port timed out in this WSL environment. Tests used the database's internal container IP instead. If local development cannot connect, obtain the current IP with `docker inspect church-app-ecosystem-db-1` and temporarily set `DATABASE_URL` accordingly; that IP can change. Compose services use the stable `db` service name internally. Resolve the host's Docker/WSL forwarding before depending on localhost publishing.

## Verified first milestone

- Node 24/pnpm workspace installation and lockfile, formatting checks, all four TypeScript package checks and production frontend build passed.
- Generated initial Drizzle SQL migration applied to PostgreSQL 17 and reapplied without changes.
- Both automated tests passed against real PostgreSQL (zero skipped), including stem uploads, invalid inputs, chart edits, restart persistence and PDF download bytes.
- Docker image builds, database health check, migration job completion and app startup verified. Docker socket permissions and loopback forwarding issues are machine-specific as described above.
- Browser smoke check at http://127.0.0.1:3002 created a song and arrangement/chart and verified them after reload. The temporary local preview uses the built frontend and same PostgreSQL database. Stop it with Ctrl+C in its process session; normal development uses `pnpm dev`. The Compose app remains configured at port 3001, whose host forwarding is currently blocked on this machine.
- Git initialized locally; no commits, remote, push or deployment created. CI configuration added, but hosted CI has not run.

## Sunday service planner

Open **Service planner** from the main navigation. On the desktop editing connection (`http://127.0.0.1:3002` in the current preview), choose **New service**, enter a title and date, and optionally set the start time, location and service notes. Multiple services on the same date are supported.

Add songs by selecting a library song and its specific arrangement; the service displays its arrangement name and key. Add prayer, reading, announcement, message or other items with a title. Each item has notes and an optional estimated duration (0 means unspecified). Use **Up/Down** to change the order, **Edit item** to revise it, and **Remove item** to remove it after confirmation. Removal affects the plan item and its notes, not the library song or uploaded resources. **Open arrangement** returns to that song and opens its rehearsal player without loading audio or starting playback automatically.

The plan shows the total estimated minutes and identifies items without durations. If a start time is supplied, item times are estimates calculated from preceding durations, not hard scheduled cues. Dates and times are entered as church-local calendar values; there is no timezone conversion or automatic clock-driven execution. The sidebar lists services by date, newest first. Expand **Service details** to edit metadata. Changes are saved explicitly by their buttons; there is no autosave.

Plans and ordered items persist in PostgreSQL through additive migration `0002`. Songs reference arrangements by ID, so library edits remain visible. A referenced arrangement cannot be removed from the database while service items depend on it. Each plan has a revision: writes lock the plan and require the expected revision. If another browser session changed it, the API returns a conflict and retains the newer data; choose **Reload plan**, review it, and retry. Reordering must contain every current item exactly once. Limits: 200 items per service, 240 estimated minutes per item.

The existing device test connection (`http://192.168.0.69:3003`) may view plans and open their arrangements, but cannot create/edit/reorder/remove plan items. Library and planner mutations remain blocked at that gateway. Authenticated slides-module controls are the scoped exception. Library/planner authentication and roles are unchanged; their editing API remains loopback-only. This is a working planning increment, with no service publication, immutable snapshots, deleting services, volunteer assignments or automatic setlist playback yet. Projection now has a separate proof of concept described below. Section markers and looping remain deferred.

Planner tests cover valid calendar dates, item/arrangement rules, CRUD persistence across reopening, metadata and arrangement changes, exact ordering, missing/cross-service IDs, rollback on invalid edits and concurrent revision conflicts. Tests create and clean up their own plans and library fixtures.

### Weekly planning and service rehearsal

Duplicate a saved service with a new title/date (the date defaults to one week later). Its ordered items, notes, estimates and service details are copied with new IDs. Music remains linked to the existing arrangements; media files are not duplicated.

Archive services to move them out of the active list. Use **Show archived services** to find and restore them. Archived orders cannot be edited until restored; they can still be printed, duplicated or rehearsed. Archiving does not freeze the linked music library.

**Print saved order** opens a clean preview with arrangement names, keys, notes and estimated times. **Print / Save PDF** uses the browser print dialog. Unsaved edits are excluded.

**Rehearse service songs** opens the saved song order, including repeated songs. Previous/Next or selecting another song stops the current player. Each song requires loading its stems and pressing Play; there is no automatic transition. Personal routing and mix preferences load automatically. Close and reopen the setlist to refresh its saved order after editing a plan.

### Musician view (web, iPad first)

Open **Musician view** from the main navigation, or use `/?musician` (including `http://192.168.0.69:3003/?musician` on the existing device test connection). Choose an active service, then a song. The saved song order is used, including repeated songs; other service items are omitted from this music queue. Close/reopen the service to refresh changes made elsewhere.

Music occupies the main page in portrait or landscape. Choose an uploaded PDF or the editable chart/lyrics. PDFs use a locally bundled PDF.js worker, fonts and image decoders; no external PDF service or CDN is used. When multiple PDFs exist, choose the version you want in **Music**. Swipe left/right in **Turn pages** mode, or use Previous/Next page. Turning past the last page opens the next song; turning back from its first page opens the previous song's last page. Editable charts have a basic 34-line page layout.

The bottom bar appears when stems or a practice track exist. Audio loads automatically when entering a song, but **Play** is always explicit. Switching songs or audio sources disposes the previous player and cancels pending downloads. Turning pages within a song does not stop playback. **Expand mixer** reveals volume, mute and output routing for every stem with automatic personal mix saving. When stems and a full mix both exist, choose **Audio**. Upload full mixes as **Practice track (full mix)** in the desktop music library. Practice tracks use the same player; personal settings also apply to practice tracks. Browser output-count and memory limits still apply. Connect the interface first and check routing before playback; loading applies your account’s default outputs and arrangement overrides.

Choose **Type note**, enter text and tap to place it, or choose **Highlight** / **Draw**. Pen-only mode ignores fingers when drawing; turn it off for finger drawing. Mouse drawing also works. Return to **Turn pages** to swipe. **Undo last mark** removes the most recent annotation; **Export page notes** downloads this page's notes as JSON. Annotations are separate from the source PDF, saved privately in this browser's local storage, and are not embedded in PDF exports. They do not sync across devices, browser profiles or origins (desktop loopback and LAN URLs have separate storage). Replacing a PDF or changing chart text creates a new annotation identity. Storage failures and conflicting edits from another tab are reported rather than silently overwriting stored notes. Keep separate exported copies before clearing browser data. User accounts, cloud annotation sync/import, offline scores, embedded annotated-PDF export and native apps remain future work. Physical Apple Pencil behavior and iPad orientation/audio transitions still need testing on the user's device.

### Pads in Charts

In **Songs → Pads**, add a pad and upload its audio parts under the keys you use. In Charts, open the mixer’s **Pad** tab to enable the player, choose a pad for the arrangement, and set the fade and pad mix. Pads match the service’s scheduled key or the arrangement’s default key. Chart transpose and capo settings affect the written chords only.

The piano-keys button starts a pad or fades it out. Turning to another song leaves the pad playing. Press the button on that song to crossfade to its matching pad, or to fade out if the song has none. The default is an eased eight-second fade. The pad and track masters are independent. Pad settings and mixes are saved on the current device. Track and service downloads include the configured pads. Enabling or changing a pad for an already downloaded track saves the matching parts automatically when connected. Downloaded pads can start and crossfade offline.

### Slides controller proof of concept

Open **Slides controller** or `/?slides` on the desktop; the existing LAN test connection also supports `http://192.168.0.69:3003/?slides`. Create a local operator name and password (minimum 10 characters), then select a service. Accounts are scoped to the slides module; this does not add authentication to the existing music library/planner. Registration is currently open on this trusted network, all operators have equal permissions, and sessions expire after eight hours. Passwords use salted scrypt; only hashes of session tokens are stored in PostgreSQL. Use this HTTP preview only on your trusted LAN, not for internet deployment. Roles, invitations, password recovery, HTTPS deployment and account administration remain future work.

The service order automatically supplies songs and non-song dividers. Song text comes **only from the selected arrangement's ChordPro chart**; the separate song Lyrics field is never used or changed. Lyrics cannot be edited or submitted through the slides editor. Update words in the music library. The initial parser handles inline chords, verse/chorus sections and aliases, chorus repeats, comments as section labels, and skips metadata and instrumental environments. Existing `[Verse]`/`[Chorus]` labels are also recognized. Unsupported directives produce review notices; this is not a complete ChordPro interpreter. Review the generated slides before presenting. Specification: [ChordPro directives](https://www.chordpro.org/chordpro/chordpro-directives/).

The pencil **Edit** button at the top right of the center panel opens formatting controls for the selected item. For songs, it sets lines per slide, extra breaks before lines, size, colors and alignment. Source section/blank-line boundaries remain automatic breaks. Formatting is stored per arrangement for reuse across services; each song occurrence remains a separate service item. Changing the chart suspends old custom breaks and displays a review warning; saving formatting adopts the current chart. Automatic text sizing fits the same 16:9 layout in thumbnails, preview and output. Non-song items can remain dividers or contain editable, ordered text slides. Their content is scoped to the service item; service duplication currently copies the planner order, not these projection records.

Single-click a thumbnail to select it without changing the live output. Double-click to show it live. The live monitor, black/restore controls and large square previous/next arrow buttons are in the right column. The touch arrows follow the same navigation and service-item cueing behavior as the keyboard. Left/Right arrows show adjacent slides within an item. Crossing an item boundary selects the next item’s first slide (or the previous item’s last slide) without changing the audience output; press the same arrow again to show that cued slide. Empty divider items are selected without going live. Arrow keys are ignored while editing text/settings, when disconnected, during a pending live command, or when held down. **Black screen** blanks the output and **Restore previous slide** brings back its saved snapshot. Open **live view** in another window, move it to the display/projector, and choose **Full screen**. That button is hidden while the audience view is fullscreen. The output is a read-only URL (`/?screen=SERVICE_ID`); it requires no operator login on this trusted LAN. Live text/style is snapshotted in PostgreSQL, so library or formatting edits cannot silently change the projected slide. A disconnected output holds its last slide and indicates the connection loss. There is no automatic fail-to-black or hardware output management yet.

Multiple operators can sign in from different devices or tabs. Controllers and live views subscribe through `/api/slides/socket` using WebSockets. After a live command commits, the server immediately pushes its saved snapshot to the relevant live views and controllers. Successful library/planner/formatting changes push fresh controller rooms and service lists; typing/viewing changes push presence events. There is no recurring HTTP polling or presence heartbeat in the frontend. Commands still use the existing authenticated HTTP API and revision checks. Presence and bounded draft previews are retained in the shared room data; their controller panel is currently hidden to keep the right column focused on live output. Editor changes now save automatically after a short typing pause; saved changes are pushed over WebSockets. Different song/item records save independently. If two people edit the same record or change the live output simultaneously, the later stale command is rejected; the editor keeps the local draft and offers **Reload saved version** after review. This is optimistic conflict protection, not character-level simultaneous text merging. A conflicting local draft can be exported before explicitly reloading the saved version. Presence follows the subscribed socket and is removed on disconnect; a server ping/pong health check detects broken connections. saved formatting, accounts, sessions and live output survive API restarts. Run one API instance for this proof of concept: updates are broadcast in-process after API mutations, not from external database writes. Stale sessions can sign out and sign back in.

Images, video, PDF slide import, transitions, richer templates, offline operation and dedicated stage displays are deferred. Slide settings/live commands are isolated in the slides module and versioned records, leaving the library's resource model available for future media references.

### Slides WebSocket transport

Both the LAN device gateway and Vite development proxy forward the single slides WebSocket endpoint. Any production reverse proxy must support HTTP Upgrade for `/api/slides/socket` in addition to ordinary API requests. Browser connections use `ws:` on HTTP and `wss:` on HTTPS. Controller tokens are sent in the first subscribe message, never in URLs; audience subscriptions are read-only and receive only output snapshots, not controller rooms or drafts. Same-origin checks, bounded messages, session expiry and logout revocation apply. The existing library/planner write restrictions on the LAN gateway remain unchanged.

A healthy connection has no scheduled application refresh. Only failed-connection retry/backoff, initial authentication/session deadlines, and server ping/pong health checks use timers. Reconnection fetches a complete current snapshot over the socket, resends presence and keeps unsaved editor drafts. The audience holds its last slide while disconnected. Revision ordering prevents stale snapshots or late HTTP acknowledgements from rolling the live output backwards. No WebSocket replay log is needed because the current state is durable in PostgreSQL. Slow connections are closed and resynchronized instead of accumulating unlimited queued updates.

### Visual slide editing and autosave

Select a service item and click the pencil **Edit** button at the top right of the center panel. The central panel shows the selected slide as a 16:9 preview; for non-song slides, type directly into that preview. Formatting is in the right column and applies to all slides in that item. There are no separate title/text forms or manual Save button. The audience output remains its last explicitly shown snapshot while editing.

Drag anywhere on a non-song thumbnail to reorder it (mouse/touch, or Space then arrow keys and Space again). Each has a corner ×, with a round **+** after the last slide. Select a thumbnail and press **Delete** to remove it; Delete inside the text preview edits text normally. The + button adds a blank slide and selects it. Reordering keeps IDs and text intact. Song slides remain generated from ChordPro in source order, without drag, add, remove or text-edit controls; line counts, breaks and other formatting remain available in the right column.

**Undo** restores the previous edit, including deleted slides, text, order and formatting. Undo is another autosaved change, not a rollback of database revision numbers. Up to 100 undo steps are retained for the current editing session; leaving edit mode clears them. Ctrl/Cmd+Z outside the text preview also invokes editor Undo. In the text preview, normal browser text undo remains available.

Autosave coalesces edits after approximately 350 ms of inactivity and sends only one revision-checked write at a time. Edits made during a save are queued as the newest snapshot. **Done editing**, item/service navigation, returning to the library and signing out flush pending changes before closing the editor. The status reads pending, saving, saved, or not saved/conflict. Forced tab closure can still lose unsaved changes; the normal browser leave-page warning is shown while changes remain pending.

A remote library/item change or rejected revision pauses autosave and preserves the local editor state. It never silently adopts a newer revision to overwrite another operator. Errors offer retry, export of the local draft, explicit reload of the saved version, or discarding only unsaved edits. Reconnecting retries a failed network save with the same expected revision; if the first write actually committed before the connection failed, the resulting conflict is kept for review. Exported editor drafts are JSON backups, not an import feature. Custom slides persist as an ordered array of IDs and text, without per-slide labels. Migration `0006_remove_slide_labels` removes existing labels while preserving slide text, order and formatting; changed records receive a new revision. Service item titles and song section names remain unchanged.

### Full editing preview on this LAN

The current WSL preview listens on port 3002 on all interfaces. Open `http://192.168.0.69:3002` from another device on the same network for full library/planner editing and slides controls. The Windows and WSL inbound firewall exceptions allow TCP 3002 only from `192.168.0.0/24`; no Windows port-proxy rule is used. This is a trusted-network preview with no library/planner authentication. Port 3003 remains the restricted playback-test connection. The preview process must remain running; its ignored launcher is `work/serve-preview.sh`. In mirrored WSL networking, testing the laptop's own LAN IP from Windows can fail even when other devices can connect. Actual device reachability must be checked from that device; Tailscale/VPN interference has occurred on this laptop before.

### Slides appearance

Within the slides app, open **Settings → Appearance** to choose **Light** (neutral panels) or **Dark** (pure-black workspace). The selection applies immediately and is saved in this browser's local storage, separately for each device and site address; new browsers default to Light. If browser storage is unavailable the choice still applies for the current session and Settings explains that it could not be saved. This is a controller preference, not a shared operator-account setting. Audience output, slide formatting, library and musician views keep their own appearance.

**Back to controller** returns to the selected service and slide. Opening Settings first flushes pending editor changes; a save conflict keeps the editor open for review. Live output continues while Settings is open, but controller arrow shortcuts are paused there. Theme changes do not submit projection edits or live commands. No database migration is required.

### App launcher and bookmarked locations

The grid **Apps** button opens a shared launcher below the toolbar button in Planning, Songs, Music Stand, Slides (including its sign-in screen), and the Admin placeholder. Music Stand is the current name for the musician view. Admin only explains the planned user/role management area; no permissions or user management have been implemented. The audience output intentionally has no app launcher.

| App               | Root               | Selected location                                                                                  |
| ----------------- | ------------------ | -------------------------------------------------------------------------------------------------- |
| Planning          | `/planning`        | `/planning/services/SERVICE_ID`                                                                    |
| Songs             | `/songs`           | `/songs/SONG_ID?arrangement=ARRANGEMENT_ID`                                                        |
| Music Stand       | `/music-stand`     | `/music-stand/services/SERVICE_ID?item=ITEM_ID&document=RESOURCE_ID_OR_chart&page=ZERO_BASED_PAGE` |
| Slides            | `/slides`          | `/slides/services/SERVICE_ID?item=ITEM_ID&slide=ZERO_BASED_SLIDE`                                  |
| Slides settings   | `/slides/settings` | `/slides/services/SERVICE_ID/settings` (retains item/slide query)                                  |
| Audience          | —                  | `/slides/services/SERVICE_ID/audience`                                                             |
| Admin placeholder | `/admin`           | —                                                                                                  |

Use these URLs on the normal editing connection (`http://192.168.0.69:3002`) or the existing restricted device-test connection on port 3003. Page routes serve the same built frontend on direct load/refresh. Missing APIs, resources and assets retain their normal 404 behavior. Root `/` opens Songs; legacy `/?slides`, `/?musician`, and `/?screen=SERVICE_ID` links are converted to the corresponding routes. A production reverse proxy must send these app routes to the API's web server (and continue forwarding the slides WebSocket endpoint).

Selecting a service, song, arrangement, slide, or music page replaces the current browser URL. Refresh restores that saved viewing location. App launcher links perform ordinary browser navigation, support bookmarks/new tabs and Back/Forward, and remember the last location per app in local browser storage when available. Selection changes within an app replace the current history entry rather than adding every page turn to Back history. Unsubmitted forms, editor undo history, annotation tool modes, and audio playback positions are not encoded in URLs; refresh never starts playback or sends a slide live. Slides app switching flushes pending automatic edits before leaving; a conflict keeps the editor open.

The Slides toolbar sidebar/arrow button toggles the independently scrolling **Services** sidebar and remembers visibility on this browser. **Today's Services** is shown when today's services exist, sorted by start time; **Upcoming Services** sorts soonest first; **Previous Services** defaults collapsed and sorts newest first. Unspecified times appear after timed services on the same upcoming/current date. Dates use the device's local calendar, update at local midnight or on returning to the tab, and do not involve server polling. Service order and slide content retain their own scroll areas; on narrow screens the service selector overlays the left side rather than compressing the slide workspace further.

### Slides service entry and switching

Selecting a different service reuses the authenticated controller WebSocket through a `select-service` message, rather than closing and reopening the connection. Catalog and room reads run concurrently. The controller rejects snapshots/live/presence events from its previous service; the server discards outdated in-flight snapshots, updates room presence membership, and retains session-expiry checks. Audience connections remain read-only and cannot change subscriptions this way. Broken connections still reconnect to the most recently selected service. No application polling or stale cached live output is introduced.

On entering a service from the selector (or opening a service URL without an explicit item bookmark), select the item and slide recorded in that service's live output. If the item/slide is gone, fall back safely to the first available item/slide. Existing explicit item bookmarks retain their selected location on refresh. Later live changes do not continually move the operator's selected item. Re-selecting the currently open service remains a no-op. Loading a service does not send a live command.

Services and Order of Service now share the same sidebar row component, selection colors, spacing, and hover behavior. Bottom dividers keep their neutral color on hover. The center work area uses equal left/right padding without reserving an empty scrollbar gutter. The Live View frame has a theme-aware border so black output remains visible against the dark workspace.

### Editing the service order from Slides

The Services sidebar can be shown or hidden without changing the width of the right output column. Both sidebar lists use flat, edge-to-edge rows and dividers. Reordering updates locally immediately while the revision-checked service change saves; a failed save reloads the current planned order.

The **Add item** button below Order of Service opens the same item form used by Planning: item type, title/label, duration, notes, and a library song/arrangement for song items. Saving appends to the actual planned service and selects the new item. Non-song items begin as dividers; use Edit and + to add slides. Song lyrics continue to come only from library ChordPro.

Drag any part of an Order of Service row to reorder it, with no separate grab handle. Touch uses a short press-and-hold before dragging; ordinary vertical scrolling remains available. Keyboard users can focus a row, press Space, use Up/Down, and press Space again. The saved order is shared with Planning and other slides controllers. Archived services cannot be changed. Reordering retains the selected item and leaves audience output unchanged.

While editing, **Delete item** appears before Undo. A short confirmation removes the item from the planned service. It does not delete its library song/arrangement/resources or blank a previously shown audience snapshot. Pending slide edits finish saving first. Cancel leaves the service intact.

These controls use authenticated, slides-scoped `POST /api/slides/services/:id/plan-items`, `DELETE /api/slides/services/:id/plan-items/:itemId`, and `PUT /api/slides/services/:id/plan-order`. They reuse Planning's transactional mutation functions, revision checks, limits and archive checks, rather than maintaining a separate projection order. Successful changes push fresh controller rooms over WebSockets. Stale changes are rejected; the add dialog can reload the service while keeping form details. Direct library and Planning write endpoints remain blocked on the restricted port-3003 gateway; signed-in Slides service-order commands are an explicit exception. No database migration is required.

### Confidence monitor

Confidence text prioritizes distance readability: long lines wrap together with their chord positions instead of forcing the entire slide into one narrow line. Chords, lyrics and the next-slide cue use the same fitted text size. Both monitor clocks use matching larger text, with space reserved below the lyrics. The elapsed timer has no visible label. Both output windows have a square fullscreen icon with four outward-pointing arrows at the top right, hidden during fullscreen.

The preview below Live View opens a separate read-only output at `/slides/services/SERVICE_ID/confidence`. Current lyrics appear in white monospace with ChordPro chords aligned above them in orange. The first line of the next slide appears in cyan, at the same automatically fitted text size. The item timer is at the lower left and the device's local clock is at the lower right, with matching sizes. The controller also has a large clock below its navigation buttons.

Showing a different service item starts its elapsed timer; moving between slides in the same item preserves it. Audience blackout does not blank this monitor or reset the timer. Live words, chords and the start timestamp are saved together in the existing output snapshot and survive reconnects/restarts. Changes to upcoming slides update the next-line cue without rewriting the currently live words. Older snapshots have no historical start time until another slide is shown. No migration is needed.

The monitor receives read-only WebSocket updates, without polling or operator drafts. Clocks redraw locally each second. Its URL uses the same trusted-network access as the audience output; audience messages omit the confidence metadata. Fullscreen is available when permitted by the browser, with a clear message if unavailable.

### Audio playback and actions in Slides

Select a song item to load tracks for its scheduled arrangement and key. The center dock uses the same transport and multitrack mixer as Charts. Use the track menu when several tracks are available.

For another service item, open **Edit → Actions → + Track** to build an ordered playlist from Songs or Media. The same Actions tab lets you choose a start slide, an optional stop slide, and a fade-out duration. Changes save automatically and use the editor’s **Undo** history. Actions are saved per service item and are copied when an item is duplicated or a service is created from a template.

In the controller toolbar, select the speaker icon labeled **Use this device for audio** once. Play and stop icons mark the slide thumbnails that trigger audio. Only that device plays service audio. Audio cues follow slides sent live from any controller, and previewing another slide leaves playback alone. A Stop audio cue uses the fade-out duration from the item that owns the playing track, even when the cue is on a later item. Audio continues when you advance to another service item. Stop it from the playback bar or with a Stop audio cue. A Play audio cue leaves the track already playing alone. Toggle the speaker icon off to release the audio device before switching controllers.

In **Actions → Timing**, set a slide to advance after a delay or choose what happens when a foreground video ends. Enable a **Slide loop** to repeat an inclusive range with a default time per slide. **Exit loop**, Enter, or a quick double press of Right Arrow takes the first slide after that range. Escape blacks out the audience output. For a countdown, add a **Countdown slide** from the slide picker and choose a duration or the scheduled service start, using the server’s timezone. Countdowns hold at zero by default. Duration-based countdowns start when the slide goes live. The **Start loop** and **Stop loop** commands in a thumbnail’s Actions submenu set the same boundaries as the sidebar. For countdowns, type above or below the numbers in the slide preview, and **Style → Countdown timer style** to change the digits independently. The timer uses CMG Sans Mono Digits by default.

In **Style → Watermark**, choose an image and set its corner, opacity, size, and distance from the edges. Use **Show watermark** or **Clear watermark** in a slide thumbnail’s **Actions** submenu. The watermark stays on the output across service items until a cue changes it. Changes use the cueing item’s background transition. Showing the same image again leaves the current watermark in place. The submenu also lets you toggle **Auto advance** for a video or countdown slide.

Timing follows the live slide. The server advances connected presentations once for all outputs. An offline controller can advance a cached presentation locally. The Live View popout linked from a controller reports when its video finishes. When no linked popout is open, the controller uses the live preview.

Migration `0039_slides_media_audio` enables audio uploads in Media. Rebuild the frontend and restart the API after applying it. Slides audio currently requires a server connection.

Slides and Charts save separate mixes for each user and arrangement, including output routes, volume, mute, solo, and master settings. Configure default part outputs in each app under **Settings → Audio**. The split audio preferences migration copies existing mixes and default outputs into both apps once.

### Images and videos in Slides

In a non-song item's editor, **+ → Text slide** adds a blank editable slide. **+ → Image/video slide** opens the shared media picker and adds the selected file as a slide. Media slides support the existing autosave, undo, delete and reorder controls. Images/videos fit inside the slide without cropping; any remaining space uses the item's solid background. Song slides remain generated from ChordPro and cannot have media slides inserted into their lyric sequence.

In Formatting, **Background → Image/video** opens the same picker. The choice applies to the item's slides and is saved with its formatting (including reusable arrangement formatting for songs). **Change background media** replaces it; **Solid color** removes it. Background media fills the frame and may crop at the edges. Background videos always loop silently. A media slide takes precedence over the item's background media.

The picker provides a root folder, nested folders, breadcrumb navigation, **New folder**, **Upload**, and folder icons. Available media types are filtered automatically for the requesting view; there is no manual filter or Refresh button. Uploads go into the currently open folder; multiple files upload in sequence. Pick a file and choose **Use selected media**. Audio is not offered or accepted. Supported containers/formats are PNG, JPEG, GIF, WebP, MP4 and WebM, up to 100 MB per file. MP4 with H.264 video/AAC audio is the most portable video choice; browser codec support still determines whether a particular file plays. Files are signature-checked and stored as generated IDs, rather than trusting filenames or accepting remote URLs. No transcoding, folder moves/renames, trash or standalone Media app is included yet.

Actual audience windows play video slides with their audio, once per load; the Live View preview and the large editor preview play silently. Overview thumbnails use cached still frames. If browser autoplay rules block playback, a **Play video** button appears in the audience window. Audience blackout removes media and stops its playback; restoring starts it again. Each audience window plays independently, so video frames are not synchronized between multiple output windows. The confidence monitor continues to show text/chords, rather than media.

Migration `0007_shared_media` adds `media_folders` and `media_assets` with a generated Drizzle snapshot. Catalog entries are independent of songs/services, ready for a future Media app. Files live under `MEDIA_DIR/projection`; back up that directory together with PostgreSQL. Existing text slides need no data conversion. New references and backgrounds are included in revision-checked edits, saved live snapshots and WebSocket output; changing an editor draft does not replace media already shown live.

`GET /api/media?folderId=UUID&kind=visual|image|video`, `POST /api/media/folders`, and multipart `POST /api/media/assets?folderId=UUID` require an existing Slides operator session. `/api/media/assets/:id/content` is a read-only output URL with HEAD and single-byte-range support for browser video seeking. The restricted port-3003 gateway forwards these routes, operator authorization, upload bodies and range headers while retaining its library/Planning write restrictions. Public media delivery has the same trusted-network scope as audience output; it is not a public internet hosting service.

Background changes in audience output and the large previews retain the previous background until the incoming image/video has loaded its first frame, then fade over 300 ms. Video surfaces use black underneath, rather than an old solid-color setting. Advancing lyrics over the same video keeps its existing player running; blackout remains immediate. These are local background fades, not network/video-frame synchronization between output windows.

Video overview thumbnails share one cached first-frame decode per asset in each browser window, with at most two thumbnail decoders running at once. The cache is bounded and failed decodes can retry on a later request. Nearby service media is warmed in advance; moving previews use automatic buffering. The device gateway preserves immutable media caching while keeping catalog and controller responses uncached. Live commands retain their in-flight guard without disabling/dimming the entire controller, and popout links have an explicit hit-testing layer above their noninteractive previews.

### Slide text formatting

The font picker includes CMG Sans, its condensed, caps and specialty families, system fonts, and a searchable Google Fonts catalog. CMG Sans Medium (500) is the default for new formatting. The bundled CMG Sans faces and their original licenses are in `apps/admin/public/assets/fonts/cmg-sans`. Google font files are fetched by the server when needed and cached by Slides for offline presentation use. The server needs access to Google Fonts for new fonts. Existing Barlow selections are retained as Google Fonts selections. No database migration is needed. The formatting panel retains the font weight, Bold, Italic, All caps, line height, Drop shadow, Text outline and Text background controls.

The text backplate is drawn behind the text lines, with opacity independent of the text color. All caps is a display transformation: stored custom text and authoritative ChordPro lyrics retain their original case. Styling is shared by the editor preview, overview, Live View preview and audience output; the confidence monitor keeps its separate monospace design. Effect changes participate in autosave and editor Undo. Slide breaks have extra spacing after the background controls.

Cancelling a file upload selection leaves the media picker open. Input-level cancellation is separated from the modal's own Escape/dismiss action. The picker toolbar aligns breadcrumb buttons with New folder and Upload; only supported images/videos are shown automatically.

Drop shadow reveals angle (0–360°), offset and blur sliders when enabled. Zero degrees points right and 90 degrees points down; offset/blur scale with the slide text size. Line height ranges from 80% to 250%, defaulting to 125%. The fitting calculation re-runs for line height, bold/italic, capitalization and webfont loading. Bold, Italic and the capital-A All caps buttons expose accessible names, tooltips and pressed states, while displaying icons only. All of these settings are saved and undoable with the item's formatting.

Formatting controls are grouped into collapsible Typography, Text effects, Slide background and (for songs) Slide breaks sections. Typography starts expanded. Every numeric formatting slider includes a number field for exact entry, including shadow angle, offset/blur, outline width, text size, line height and opacity. Invalid/empty intermediate input is not saved; leaving the field restores the last value or clamps a number to the allowed bounds.

Font and weight choices are saved as part of themes and item overrides. CMG Sans offers Thin through Black. Slides requests the nearest available Google Fonts face when a family omits the selected weight or italic style. PowerPoint export uses the chosen font name and keeps slide text editable.

### Shared slide themes

Open **Slides Settings → Slide themes**, or **Manage themes** above an item's formatting controls. `/slides/themes` and `/slides/themes/THEME_ID` are bookmarkable. Create a named theme in the dialog; select **Copy the current theme** to duplicate its current saved appearance, or leave it unchecked to copy Default. Editing uses the same preview, grouped formatting, autosave, Undo and conflict protection as item formatting. Theme samples are read-only; lyric pagination and slide structure are not theme settings. **Default** is one permanent theme whose appearance can be edited directly; it cannot be renamed or reassigned to another theme.

An item's **Theme** selector offers **Custom formatting**, **Default**, and other named themes. Selecting a theme applies its appearance and clears previous overrides while retaining the item's line count, lyric breaks and custom slides. Changing an inherited setting creates a local override. Overridden controls show an indicator and Reset action; Item overrides lists every override and offers individual/all reset actions. Selecting Custom formatting detaches the item while keeping its current resolved appearance. These changes participate in editor Undo and autosave.

Each item selects one theme, with optional local appearance overrides. New items use the permanent Default; other named themes are independent alternatives. There is no movable default designation or second way to follow the default. Font, text effects, colors and background media can be inherited; line counts and lyric breaks always remain local to the arrangement. Song arrangement formatting and theme links are reused whenever the arrangement appears again. A solid-color override can explicitly suppress an inherited image/video background.

Migration `0008_slide_themes` creates a named default theme and church settings with revision checks. Existing saved items retain custom formatting until explicitly linked; only previously unformatted items initially use Default. No existing live snapshot is rewritten. Theme edits refresh linked controller previews over the existing WebSocket, while live audience output changes only on a subsequent live command. An item editor whose shared theme changes keeps its draft and asks for a reload rather than overwriting another operator. Theme editing has the same conflict behavior; navigation flushes pending theme saves.

Authenticated APIs are `GET/POST /api/slides/themes`, `PUT /api/slides/themes/:id`, with revision-checked theme editing. They are supported through the restricted device gateway without opening unrelated library writes. There is no theme deletion or service-wide override tier in this iteration. Integration tests use a separate temporary database (the test database account needs CREATE DATABASE permission), so church-default tests do not alter real services or race other tests.

Migration `0009_fixed_church_theme` removes the former default-designation table. Legacy null/default-following bindings become ordinary links to the fixed Church default. If a different default had been selected, its current appearance is retained as Church default; any distinct older appearance still in use is preserved as a clearly named Previous Church default theme. Existing custom formatting, overrides and live snapshots are unchanged. The former default-assignment API and both related UI choices have been removed.

Opening Manage themes from a service-item editor remembers the service and item. Back/Done returns to that item in edit mode, using its latest saved appearance. The return context is retained in the Themes URL across refreshes. Opening Themes from Settings still returns to the controller. If the original item was removed or the service archived while away, the controller explains that it is no longer available for editing.

### App launcher names

The launcher lists Plans, Slides, Media, Songs, Charts and People, in that order. Plans replaces Planning, Charts replaces Music Stand, and People replaces Admin. New bookmarks use `/plans`, `/charts` and `/people`; previous `/planning`, `/music-stand` and `/admin` links remain compatible and preserve selected service/item/page queries. Existing remembered app locations are carried forward. API/module names are unchanged.

A smaller gear-icon **System settings** link appears beneath the app grid and opens `/settings`. It uses the same pending-edit flush as app links. Media and System settings currently have placeholder pages; People retains the former Admin user-management placeholder. Slides' own Settings remains separate for appearance and themes.

## People and app access

Open **People** from the app switcher as an Admin to create accounts, reset passwords, disable users, and assign app access. User Type is either **User** or **Admin**. Admins have every app and System settings; Users only see the apps granted to them. Users with People access can manage regular accounts and groups/roles, including assignments for Admins. Only Admins can edit Admin account details, create Admins, or promote Users to Admins. An enabled Admin must always remain.

Existing Slides accounts retain their passwords and become Admins when migration 0010 runs. New installations offer a one-time first Admin setup; after that Admins and Users with People access can create regular accounts. All apps share an eight-hour session. Password, User Type, enabled status, and effective app-access changes revoke that user's sessions and disconnect their controller sessions. Profile names and group assignments preserve sign-in. Users can sign out from the app switcher in every app. Audience/confidence outputs and projection media content remain public for output windows on the trusted local network.

Slides access permits editing slides, but adding, deleting, or reordering service items requires Plans access too. These permissions are enforced by the API. Apps share read access needed for their own screens (for example Charts can read its services, songs, and resources). The device preview on port 3003 retains its existing restriction on library writes.

Create ministry groups in People → Groups, then add roles within each group. On a user, assign any number of groups and roles within those groups. Removing a group or role removes its assignments. Accounts can be disabled rather than deleted. Assigning service items to groups and scheduling required roles is deferred.

People accounts include separate first and last names alongside the login username. Existing accounts start with blank name fields. Users and Groups use independently scrolling sidebars and detail panes; user group assignments expand their roles inline.

## Service types and templates

In **Plans → Service types**, create a type (for example Sunday Morning Worship or Youth Service) and choose its default slide theme. Theme appearances are edited in Slides as before. Existing services remain untyped with their existing formatting until you assign a type.

In **Plans → Templates**, create a template for a type. Templates have no calendar date, may have a start time, and can contain normal service items plus unassigned song placeholders. Open the template in Slides, or select it under the collapsible **Templates** section there, to prepare its slides and formatting. Template outputs cannot be sent live.

To schedule a service, choose its type and optionally **Create from template**. The new service receives independent item IDs and copies of the template's item slides and formatting, along with the template's time, location and notes. Subsequent template edits do not rewrite existing services. Fill song placeholders by editing their service items in Plans and choosing library arrangements.

Song formatting is reused per arrangement **and service type**, so the same arrangement can have different layouts in Youth and Sunday services. New items inherit **Service type default**; explicitly chosen themes and custom formatting remain available. Changing a type's default updates inheriting items, while preserving item overrides. Live output stays unchanged until the operator sends a slide again. Shared theme edits still update all items explicitly linked to that theme, across types.

Template and type management requires Plans access. Slides access allows slide formatting; modifying template/service order still requires Plans access. The device preview keeps its existing restriction on Planning writes.

## Song library arrangements

Songs uses the shared app sidebar. Each active arrangement is a tab, and the plus button opens a new arrangement form. Arrangement selection is included in the bookmark URL. New songs receive a **Default** arrangement in the same transaction; existing songs are unchanged.

The arrangement's **ChordPro chart** is the source of lyrics. The separate song Lyrics input and rehearsal controls have been removed from Songs; existing legacy lyric values are retained without being used for projection. In **Keys**, choose a key or use **Add key**. Under **Resources**, choose **PDFs**, **Tracks**, or **Multitrack stems**, then drop or select files and upload them in that key.

**Move arrangement to trash** hides an arrangement and trashes its active resources together without deleting files or service references. It is excluded from new service-item arrangement selections. Restore it from **Trashed arrangements** on the song. Resources already in trash before the arrangement was trashed stay in trash after restoration. Trashed arrangements cannot be edited or receive uploads, and their resource downloads are blocked until restored. Existing service references and slide records remain intact.

Songs can also be moved to trash using the icon beside the song title. Use **Show trashed songs** in the sidebar to restore a song. Song trash hides all its arrangements and resources together; restoring the song preserves any arrangements or resources that were already in trash. Service references are retained.

ChordPro slide sections recognize bracketed Spanish labels such as `[Verso 1]`, `[Coro]`, `[Pre-coro]`, `[Interludio]`, `[Refrain]`, and `[Instrumental]`, alongside the existing English labels and ChordPro section directives. Entire sections containing chords without lyrics produce one blank audience slide, while retaining their chords on the confidence monitor. The upcoming-line cue includes aligned chords, including when the next slide is instrumental or belongs to the next service item. Existing live snapshots remain unchanged until another slide is sent; charts whose newly recognized structure changes may need saved custom breaks reviewed.

Service lists in Plans (including Templates), Slides, and Charts have a filter icon that reveals Service Type checkboxes. Multiple types or **No service type** can be selected; **All service types** clears the filter. Each app remembers its own selection on this browser. Filtering a list does not unload the selected service.

The media picker accepts static SVG images (up to 5 MB), with XML validation and active-content removal. Uploaded SVGs are delivered with a restrictive document policy, including through the device connection. Foreground images such as transparent PNGs and SVGs retain the selected image/video slide background beneath them; live/editor previews play background videos muted as before.

Slide themes can be created, renamed, and deleted in the theme manager. New themes copy Default unless “Copy the current theme” is selected. The built-in Default keeps its name and cannot be deleted. Deleting another theme returns linked items to their service type default (or Default), preserving local overrides and slide layout. Service types whose default theme was deleted return to Default. Changes are shared immediately; existing live output remains a snapshot until another slide is shown.

Charts currently uses the shared dark appearance. Native ChordPro charts show song and arrangement details, bold chords above their lyric anchors, section headings and instructions. The reader fills the available screen with one to three columns before paging horizontally; resizing reflows the chart. ChordPro column/page breaks are honored. PDF resources keep their existing page rendering, and playback remains available. Native-chart annotation storage is scoped to the chart content and layout, so marks are not placed over unrelated text after a reflow; previous raw-chart notes remain in browser storage.

### Large WAV arrangements

PCM WAV (8/16/24/32-bit), float WAV (32/64-bit), and supported extensible/RF64 files use byte-range streaming. Song length and total WAV file size no longer determine browser memory use: the player reads metadata, prepares a bounded window of audio, schedules each stem on the same clock, and releases played sections. Existing mono/stereo USB routing, gain, mute, and personal preferences still apply. Start and seek buffer before playback resumes. If data arrives too late, all stems stop together and Play buffers a synchronized retry; it does not let individual stems drift. Keep the browser visible and the network connected. The window adapts to channel count and sample rate. Up to 32 stems are supported. MP3/FLAC/M4A/Ogg still use whole-file decoding (250 MB combined source, 512 MB decoded, or 128 MB decoded when mixed with streaming WAV).

Audio uploads now stream directly to disk and accept up to 1 GB per file; PDF uploads remain limited to 100 MB. `/api/resources/:id` supports standard single byte ranges, suffix ranges and HEAD, including through the device proxy. This is an initial streaming implementation and requires end-to-end testing with the intended iPad/interface and real arrangements before relying on it live.

Charts now uses a minimal reader interface: swipe horizontally through pages and across songs, or select a song from the set list. The music/tool selectors, page/song navigation bars, and annotation action buttons are temporarily removed. Existing annotations remain stored and visible. The compact dock places icon-only Play/Pause and Stop controls before the seek bar, playback time after it, and a chevron above it for opening the scrolling mixer while transport remains visible.

### Device audio preparation

Charts automatically caches immutable audio byte blocks in IndexedDB, partitioned by signed-in user and server origin. It prepares and decodes the current song's starting window before enabling Play, reads WAV headers in one request for ordinary files, and warms the next song's starting source audio at lower network priority. Play then schedules already prepared buffers rather than beginning the starting download. RAM use remains bounded; persisted source blocks are assembled only for the requested interval.

In the set list, **Device audio → Save service audio** downloads the service's stems (or the first practice track when no stems exist). It reports progress, supports cancellation/resume without re-downloading completed files, and checks successful storage writes before reporting completion. **Clear saved audio** removes this account's audio cache on this browser. If IndexedDB or its quota is unavailable, streaming continues and saving reports the problem. The cache requests persistent storage when the user chooses Save, but browsers may still remove site data. Use the same website address when preparing and performing; public-domain and LAN addresses have separate storage. Audio caching does not make sign-in, services, PDFs or the whole app available offline.

For remote live use, save the entire service on each device before the service and verify completion. Automatic next-song preparation is best-effort; it is not a replacement for preparing the service. Saved raw WAV audio still needs decoding when a new song is selected, and Safari still requires an audio-unlock user interaction. The initial download cannot be eliminated; caching avoids repeating it and moves preparation ahead of the performance.

Saved WAV arrangements use a shorter decoded startup buffer (normally four seconds,
subject to the existing memory window) and fill the larger playback runway after
starting. WAV sample conversion runs in a Web Worker, with a cooperative fallback
when workers are unavailable. A separate 48 MiB decoded-buffer LRU accelerates
reopening songs and exact chunk reuse; it is disposable, clears when accounts or
the device audio cache change, and does not replace the persistent source files.
The next song's first decoded chunks are prepared without opening another audio
device. Internet streams retain the larger startup buffer for continuity.

Charts uses one native horizontal scroll-snap strip across the service, with real
pages sized to the reader viewport. The current and two neighboring pages on
each side render in advance (including PDF canvases); other page slots retain
their size without allocating canvases. Touch inertia and interruption are
handled by the browser. Mouse dragging and arrow keys use the same strip.
Song/audio selection updates only when a page settles. Incoming metadata and
PDF page counts are applied while idle, preserving the logical page anchor.

### Temporary PowerPoint export

Slides has an export/download icon in the top toolbar for the selected service.
It flushes the current editor, fetches a fresh resolved service snapshot and
exports every slide in service order as a 16:9 `.pptx`. Items with no slides are
skipped; intentional blank slides are retained. Text is exported as editable PowerPoint text boxes, with image backgrounds
and image slide content as separate layers. Native text formatting follows the
slide theme; install the same fonts in PowerPoint for the closest match. Text is
also included in speaker notes.
Video backgrounds and video slide content are omitted, using black underneath;
image content (including PNG/SVG transparency) remains included. Generation runs
locally in the browser with progress and cancellation and never changes live output.

### Audio interface changes in Charts

Charts watches browser device/output changes and checks output capacity when the
page returns to the foreground. A detected change reconnects audio, preserving
the position and current personal mix, and leaves playback paused. Saved routes
are reapplied where available, otherwise Stereo 1/2 is used without replacing the
saved choice. The circular-arrow button below the Master fader reconnects manually.
No microphone permission is requested. Device events/list visibility depend on
browser support, permissions and HTTPS; on plain LAN HTTP or browsers that hide
changes, use the manual button. Swaps between equally sized interfaces can be
invisible to the browser. Reconnection uses the existing audio cache, but is not
guaranteed to be instantaneous. Test USB hot-plug behavior on the actual device.

### Foot pedals in Charts

Open Set list → Foot pedals. AirTurn DUO BT-200 and similar Bluetooth keyboard
pedals work through ordinary key events, including on iPad over LAN HTTP. Pair in
keyboard mode: AirTurn recommends Mode 2 on iPad/iOS and Mode 3 on desktop. Mode 1
(AirDirect) is not supported by this browser implementation. Arrow Up/Down,
Left/Right, and Page Up/Down turn pages by default; Space toggles playback.

Choose Learn beside an action, then press a pedal to assign it. Actions include
previous/next page, previous/next song, play/pause, play, pause and stop. Mapping
one input to a new action removes its previous action. Clear removes an action's
bindings; Restore default mappings resets them. Mappings belong to the signed-in
account in this browser's local storage (not synced between devices). Typing in
inputs, open dialogs and native keyboard button activation are protected; a
deliberately learned Space binding can override native button activation. Page
turns use the same reader animation as keyboard/swipes and can cross song boundaries.

MIDI requires HTTPS (or localhost), a browser implementing Web MIDI, and explicit
Enable MIDI permission. Safari/iPadOS currently does not expose Web MIDI; use the
pedal's keyboard mode there. No SysEx or MIDI output is requested or sent. Learn
supports Note On, CC rising across value 64 (release below 64), and Program Change
on channels 1–16. Note Off, velocity-zero notes, held CC/notes and MIDI clock do
not cause extra actions. MIDI inputs reconnect while Charts stays open; selected
input filtering is available. MIDI access is released on leaving Charts. Tap Play
once to unlock browser audio before relying on MIDI playback commands. Switching
songs stops the old player and loads the new song without starting it automatically.

Sources: [AirTurn modes](https://www.airturn.com/blogs/support/faq),
[Web MIDI requirements](https://www.w3.org/TR/webmidi/),
[browser compatibility](https://github.com/mdn/browser-compat-data/blob/main/api/Navigator.json).

#### iPad keyboard-pedal compatibility mode

Some iPad/WebKit Bluetooth devices send keys to native apps but dispatch no web
keyboard events unless a text field has focus. In Set list → Foot pedals, enable
Compatibility mode to activate pedal input, then press a switch. Last key
received shows whether Safari delivered it. The actual editable input stays
visually concealed. A small Pedals button in the header shows a green dot when
input is focused; tap it to reactivate input. Learn focuses it automatically.
Chart/player taps restore focus, while ordinary text fields, menus and dropdowns
are left alone. Safari may still require a tap after switching apps or reloading. This is an optional workaround, not a confirmed fix for every pedal or
iPadOS version. It does not use MIDI or require HTTPS. If nothing is received even
with that field focused, WebKit may still be withholding the input; trying a
regular connected Bluetooth keyboard is another reported workaround.
Reference: https://bugs.webkit.org/show_bug.cgi?id=290779

### Install εpsilon on Android / iPad

The frontend includes a web app manifest, standalone display settings, the Bible
app icon (192/512px), a maskable Android icon and an Apple touch icon. Open your
server's **HTTPS** address, sign in, then use Chrome → Install app / Add to Home
screen on Android, or Safari → Share → Add to Home Screen on iPad. Browser wording
varies. The installed app opens the εpsilon home page and all apps remain under
the same installed scope. Direct app/service URLs remain bookmarkable.

Ordinary `http://192.168…` and `http://100…` Tailscale addresses do not meet Android
PWA secure-origin requirements. Tailscale encrypting the tunnel does not change
the browser's HTTP origin. Use trusted HTTPS; accepting a certificate warning is
not a substitute. Installed mode does not add offline sign-in/service loading:
the existing Charts audio cache remains unchanged. Switching from an HTTP address
to a new HTTPS origin requires signing in again. Device-local audio, annotations
and pedal mappings belong to the old origin and do not automatically transfer;
account-level routing and mixes stay on the server. No service worker intercepts
API requests or caches private account data.

Tailscale Serve is one private HTTPS option. On the machine running Tailscale
that can reach the app at `http://127.0.0.1:3002`, review its current configuration:

```sh
tailscale serve status
tailscale serve --bg http://127.0.0.1:3002
```

If you use Docker on another server, replace `3002` with its published application
port. If Tailscale is on Windows and the app is in WSL, first confirm that the app
loads at that localhost address in Windows. The command prints an
`https://<machine>.<tailnet>.ts.net` URL; use that URL from the phone while Tailscale
is connected. MagicDNS/HTTPS certificates may need enabling in the tailnet admin
console. Keep any existing Serve configuration in mind; do not reset it blindly.
Tailscale Serve stays private to the tailnet's access rules. Tailscale Funnel is
a separate public-sharing feature and is not needed for this setup.

The app does not configure Tailscale or issue certificates automatically.
See [Chrome install criteria](https://web.dev/articles/install-criteria) and
[Tailscale Serve](https://tailscale.com/kb/1312/serve).

### Arrangement lengths and slide fitting

Arrangements have an optional length, editable in their Songs tab as `minutes:seconds`. The first successful stem or practice-track upload with readable audio metadata fills that arrangement’s unset length. Existing lengths are preserved; PDF uploads do not affect them. Adding a song to a service selects its first arrangement. Selecting an arrangement rounds its length up to whole minutes for the estimated duration. The estimate remains editable.

In Slides formatting and theme typography, **Shrink text without wrapping** preserves explicit line breaks and reduces each slide's text size independently when needed. Existing themes retain normal wrapping until enabled.

### Responsive app navigation

The top-left menu button opens or closes the app sidebar. It starts open at widths of 768px and above, occupying space beside the content. On smaller screens it starts closed and opens over the content; tapping outside or pressing Escape closes it. Sidebar and Services → Items transitions respect reduced-motion preferences.

Charts settings are available at `/charts/settings` from the toolbar gear. A service's item menu includes **Download tracks offline**, which changes to **Clear downloaded tracks** once all its audio is saved. That clear action removes only the audio resources belonging to that service for the current user. Charts settings shows total device audio storage and **Clear all downloads**. Disabling tracks stops playback/loading and prevents offline downloads until re-enabled.

## Health-check logging

Successful `GET`/`HEAD /api/health` requests are quiet by default to reduce idle
Docker log writes, especially on NAS disks. Failed health checks and ordinary
requests remain logged. Health-check scheduling is unchanged.

Set `LOG_HEALTH_CHECKS=true` in the backend environment to enable normal request
and response logging for successful health checks. For either Compose deployment,
set it in the environment file and recreate the app container; restarting an
existing container does not update its environment. For the published-image setup:

```sh
docker compose --env-file .env.images -f compose.images.yaml up -d --force-recreate app
```

This option requires an image containing this change. It does not disable Docker's
own health-status tracking or PostgreSQL background activity.

## Offline Charts PWA

Charts can now launch without a server connection after preparation on the same
device and origin. Use **trusted HTTPS** (including a correctly configured HTTPS
reverse proxy or Tailscale HTTPS address); an ordinary LAN HTTP address cannot
install the offline service worker. Localhost is supported for desktop development.
Use a production build, not Vite's development server.

1. Open εpsilon in Safari over HTTPS and sign in while connected.
2. On iPad, use **Share → Add to Home Screen**, then open the installed app and
   sign in there if necessary. Open services in that installed app; do not
   assume Safari and the Home Screen installation share storage or login state.
3. Open a service in Charts while connected. A background worker saves its order,
   arrangements, ChordPro charts, PDFs, annotations and transpose preferences.
4. Under **Charts Settings → Offline services**, check that the app can launch offline
   and the service is listed as **Saved for offline use** before disconnecting.
5. Close the app, enable airplane mode, then reopen it. The homepage keeps Charts
   and Slides available offline and hides assignment cards. Cached services appear
   in the service selector. Bookmarked service and settings routes also open offline.

Opening a service online refreshes its IndexedDB copy. The refresh is published
in one transaction, so a failed update preserves the previous complete copy.
Opening a service online or offline renews its two-week retention period. Charts
purges expired copies when it checks the cache. Cached services belong to the
signed-in account. Signing out locks offline access immediately; an offline logout is completed
against the server on the next connection. A reachable server's 401/403 always takes
precedence over the remembered account. Offline access has no time expiry, as intended
for this increment. Charts checks permissions again when the app returns to the
foreground and resumes the live service when the server is reachable. Other apps
require a connection unless they support offline use.

Charts settings lists cached services and their estimated storage usage. Audio
download controls remain separate. iPadOS can evict website data, and users can
clear it in device settings. Readiness
is verified again when opening a downloaded service; incomplete data is not treated
as ready. Changing hostname, protocol, port, browser or installation can create a
different storage area and requires signing in/downloading again.

Offline Charts supports ChordPro and PDF reading, annotation, transpose, and pedal
page controls. Offline transpose edits are sent to the server when Charts next
refreshes that service online. The playback bar remains hidden for offline copies. Existing online playback and audio downloads
continue to work normally. Offline layout/UI settings remain device preferences.

The service worker precaches only built application files (including lazy chunks,
fonts and PDF renderer assets), never general API responses or private media.
`sw.js`, HTML and the manifest are served with revalidation headers. Updates install
in the background but do not forcibly replace an active application: close all
εpsilon tabs/windows, then reopen to activate a waiting update. No automatic reload
interrupts a chart session or playback.

Validation: automated tests cover interrupted/cancelled/failed downloads, account
partitioning, reopened IndexedDB copies and PDF bytes, invalid/missing data, selective
removal, offline identity, cached cold navigation, asset completeness checks and
service-worker update isolation. A real iPad acceptance test should still include
closing every app window, enabling airplane mode, reopening the Home Screen app and
turning through both ChordPro and PDF songs in a saved service. Browser shell launch
was also checked locally with the server stopped; iPad storage and installation
behavior requires device testing.

## Offline Slides

Open a service in Slides while connected and leave it open until the presentation
download progress bar disappears. Slides keeps the service order and deck in
IndexedDB and uses the existing presentation cache for fonts, images, videos and
PDFs. When offline, the Services list offers presentations previously opened by
the signed-in account. Opening a saved service renews its two-week retention period.

Use the controller arrows, keyboard, slide tiles and blackout as usual. The
audience and confidence popouts follow in the same browser and storage context.
Local cues stay on the device. When the server reconnects, Slides resumes the
server's live output. Editing and collaboration require the server. Cold offline
launch uses the production PWA served over HTTPS.

## Audio boundary regression

Streamed PCM WAV chunks use a short, phase-aligned overlap with complementary
linear gain ramps. Each source starts from its guarded first sample with a silent
gain default, allowing its resampler to settle before it contributes audio. The
blend preserves unity gain and the shared song timeline. Fully decoded compressed
stems run continuously rather than restarting at each WAV chunk boundary.

Automated engine checks cover synchronized starts/seeks, bounded large-file reads,
unity-gain joins, mixed-format playback, envelope cleanup and buffer underruns.
For a real browser render check, run the frontend development server and open
`/test/audio-render.html`, then press **Run render checks**. This compares streamed
output against an uninterrupted reference using `OfflineAudioContext`, including
44.1/48/96 kHz conversions and fractional seeks. It renders silently and reports
PASS/FAIL and numerical error; it does not send sound to the speakers. The fixture
is a development-only page and is not included in the production application.
Physical iPad/interface listening tests remain necessary for hardware-specific
glitches and real-time CPU starvation.

## NAS health-check frequency

The database and app Docker health checks default to **60 seconds**. Frequent probe
execution caused substantial Docker-daemon writes on the tested Synology NAS even
when successful app health-check logs were suppressed. These longer intervals
reduce probe executions; PostgreSQL durability, maintenance and data mounts are
unchanged. Both containers require three consecutive failed checks before becoming
unhealthy. Docker health status alone does not restart an unhealthy container.

Override `DB_HEALTHCHECK_INTERVAL` and `APP_HEALTHCHECK_INTERVAL` in `.env.images`
when a different monitoring frequency is needed. Successful app probe logging is
still controlled separately by `LOG_HEALTH_CHECKS`.

Compose overrides the app image's health-check interval, so an existing deployed
image can use the new interval without pulling/rebuilding it or running migrations.
Preserve deployment-specific volume/bind mounts when updating Compose. Apply the
configuration with the currently installed images:

```sh
sudo docker compose --env-file .env.images -f compose.images.yaml config --quiet
sudo docker compose --env-file .env.images -f compose.images.yaml up -d --no-deps --pull never db app
```

This briefly recreates the database and app containers. Do not add the temporary
`compose.quiet-test.yaml` or `compose.logging-test.yaml` used during diagnosis.
A plain `docker compose restart` does not apply health-check configuration changes.
Longer check intervals also mean slower readiness reporting: a normal startup may
wait up to roughly one minute for the database check and another minute for the
app check. No `start_interval` setting is required, preserving Docker 24 compatibility.

Check the effective intervals without printing database credentials:

```sh
sudo docker inspect epsilon-preview-db-1 epsilon-preview-app-1 \
  --format '{{.Name}} {{json .Config.Healthcheck}}'
```

The interval should be `60000000000` (60 seconds in nanoseconds) and `Test` should
not be `["NONE"]`. After startup settles, compare idle disk activity with browser
clients closed; reduced probe activity cannot eliminate unrelated NAS writes.

### Languages

English and Español are available throughout the interface. Admins can choose
the server's default in **System settings → Default language**. Each user can
choose **My Account → Language**, or leave **Use server default** selected.
Existing accounts follow the server default; the initial server default is English.
Changes apply on the user's next account refresh/reconnect. The last resolved
language and account preference are retained for offline Charts on that device.
Song lyrics, chart content, names and other user-authored content are not translated.

Interface messages live in `packages/i18n/src/en.json` and `es.json`, using the
same keys and named interpolation tokens in both catalogs. Technical names such
as ChordPro, MIDI and font families remain unchanged. Keep enum values, routes and
stored data separate from translated display labels. `apps/admin/test/i18n.test.ts`
checks catalog parity, interpolation, literal translation calls and visible JSX.
API errors use the requesting app's `Accept-Language` header. Apply database
migrations as usual when updating an existing installation; no existing account
or service data is rewritten by the language migration.

On the sign-in page, **Remember me** keeps the server session in an HttpOnly
cookie for 30 days. Active remembered sessions renew when fewer than seven days
remain; normal sessions retain their eight-hour lifetime. Sign-out, disabling an
account, and password resets still revoke access. No persistent browser-storage
login token is added. Apply database migrations when updating an installation.

### Slides resource preparation

The controller sends live cues and receives acknowledgements on its existing
WebSocket. The server validates revisions and sends updates directly to the
other controllers and outputs. Media preparation runs separately.

Slides shows its console before the presentation arrives. A dedicated worker checks
IndexedDB and prepares the live slide (or the first slide when nothing is live)
before downloading the rest of the selected presentation. The slide grid can show
text as soon as its font is ready. Live previews and audience windows use local
media when ready. The controller shows presentation download progress at the
bottom of the right column.

Images, videos, and downloaded Google fonts are reused across reloads and presentations in
the same browser storage. Assets expire after 14 days without access. Browser
storage limits still apply. When storage is unavailable, Slides can use media
from the server.

### Media workspace and Trash

Open **Media** to browse folders, upload images/videos (including multiple files),
download, rename, move, and move files to Trash. The same folders are available in
the Slides media picker. Files keep their IDs and content URLs when moved or
renamed, so saved themes, slides, and live snapshots continue to resolve them.
Folder moves reject cycles; folders must have no active contents before they can
be trashed. Upload formats/limits match the Slides picker: PNG, JPEG, GIF, WebP,
SVG, MP4 and WebM; 100 MB maximum, with SVG limited to 5 MB.

**Trash** includes deleted media, empty folders, songs, arrangements and song
resources (stems, practice audio and PDFs). Deleted parents group their children;
restore the song/arrangement first. Restoring an arrangement restores only the
resources deleted with it, preserving earlier individual deletions. If a media
file's original folder is no longer available, restoring puts it at the root.
Trashed media remains playable by existing slide references until permanently
deleted. Emptying Trash requires confirmation and removes stored files as well as
metadata; permanently deleted media can no longer be used by those slides.
Songs/arrangements still referenced by any service or template remain in Trash.

Management and Trash require Media access. Viewing/restoring/emptying musical
items additionally requires Songs access; Admins have both. Slides users retain
the existing picker upload/folder creation permissions. Failed storage cleanup is
kept in a durable queue and retried on the next **Empty trash**, without idle
polling. Apply migration `0025_spicy_loki.sql` when updating an existing server.

Media selection changes only through checkboxes, with Shift-click ranges and Select all.
Clicking a row does not select it; a folder icon or name opens that folder.
Selected files/folders can be moved together using the Move action or dragged
onto a folder row or a sidebar folder. On touch screens, hold a row briefly to
start dragging; the checkboxes and Move action are also available. The sidebar lists All media, top-level folders and Trash; nested folders remain
in the main browser. Sidebar items are drop targets only. Dropping onto Trash asks for confirmation. Moves and
bulk trash operations validate the whole selection in one transaction.
Each Trash row has a permanent-delete icon; a selection can also be permanently
deleted without emptying unrelated Trash items. Service-reference protection and
the durable file cleanup queue apply to both deletion paths.
Dragging files or directories from the computer into the browser uploads them,
preserving nested and empty folders. Existing folders with matching names are
reused; normal upload format and size limits still apply.

Media folder and Trash navigation use browser history. Back/Forward restores the
previous location and clears the old selection; reselecting the current folder
does not add another history entry. Reloading keeps the bookmarked folder.

Video previews are generated on the server using FFmpeg and persisted under
`MEDIA_DIR/thumbnails`. New uploads prepare their preview before returning;
existing videos generate one on first thumbnail request. The Media workspace,
Slides media picker and slide overview reuse the same cached JPEG. Generation is
limited to two processes at a time with a timeout and atomic file publication;
failed previews fall back to a video icon. Renaming/moving retains the thumbnail,
and permanent deletion removes it with the original. There is no idle scanning.
The Docker runtime includes FFmpeg. For local development, install FFmpeg on the
API host (`sudo apt-get install ffmpeg` on Ubuntu) and keep it on PATH. The API
tests exercise real MP4/WebM preview generation, so FFmpeg is required there too.

### Personal account settings

**My Account** lets signed-in users edit their first/last name and username,
change their password after confirming the current password, and upload or remove
a profile picture. Photos accept PNG, JPEG or WebP up to 5 MB and are converted
to a 512 × 512 JPEG with metadata removed. The small processed photo is stored
atomically with the user in PostgreSQL, so database backups include it. Photos
appear in the account menu and in the People user list/editor. Requests to fetch
photos require a session: users can read their own; people with People access can read People photos.
Photos are not added to the shared Media library or offline shell cache.

Personal endpoints derive the target user from the authenticated session and
reject permission/target-ID fields. A People app grant allows regular-account management and group assignments;
Admin account details and promotions remain restricted to Admins. Changing a password
rotates the current session, preserves its remembered-session setting, and revokes
older sessions and Slides connections. Current-password checks are rate limited.
Apply migration `0026_massive_omega_red.sql` when updating an existing server.

## Service scheduling and confirmations

In **Plans**, select a service or template and open **People and roles**. Check its
responsible groups, then add the required roles from each group. Requirements apply to the service. Add the same role several times
when you need several people, such as two Singers or two Electric Guitar players. Set up
group memberships and roles in People first; the person selector lists enabled
members who have the required role in that group. Assigning people requires Plans
access, and does not require People account-management access.

Templates store responsible groups, role requirements, and optional default people.
Creating a service from a template copies those defaults as new Unconfirmed
assignments. Template assignments do not appear on anyone's dashboard and cannot
be confirmed or declined. If a default person is disabled or no longer has that
group role, the new service leaves that requirement unassigned. Duplicating an
ordinary service copies requirements with no assigned people or previous responses.
One person cannot occupy two copies of the same role within a responsible group.

Service lists in Plans, Slides and Charts show staffing indicators. Red
exclamation means an assignment was declined; orange exclamation means someone
is still needed; yellow question mark means all requirements have people but
some are unconfirmed; green check means everyone confirmed. A decline takes
priority over missing people, which takes priority over unconfirmed responses.
Services without requirements and templates do not display an indicator.

Assigned users see **My assignments** on the home dashboard, even if they do not
have Plans access. Confirm and Decline update only their own assignments; both
remain on the dashboard afterward and the user can change their response.
Assigning a different person resets the requirement to Unconfirmed. Responses
and staffing changes use revision checks so a stale page cannot silently overwrite
another person's changes. Removing a service item does not affect scheduling;
removing a responsible group removes its requirements and assignments. Removing
a role in People removes the corresponding requirements. Disabling an assigned
account marks its requirements as needing someone again.

Archived services and services that have ended are excluded from the dashboard.
When both a start time and estimated item durations exist, their sum defines the
end time. Otherwise assignments remain through the service's calendar day.
The dashboard removes expired entries while it is open and refreshes on returning
to the window. Service times use the server timezone: set `TZ` to your church's
IANA timezone (for example `America/Guatemala`) in your deployment environment.
The supplied Compose files default to UTC. Migration 0027 adds the scheduling
tables without changing existing service or account data.

Migration 0028 simplifies requirements to the service level and permits repeated
roles. Existing item-scoped requirements retain their IDs, assigned people, and
responses; their association with the individual service item is removed.

Offline shell updates activate only after all new app files have been cached.
They do not reload open Charts, Slides, or dashboard pages. Existing pages keep
their running code, and lazy assets from older versions remain available until
those pages close. Old pages that cannot report their version conservatively
retain their caches. Current pages report their entry scripts and stylesheets so
unused shell versions can be reclaimed safely. A normal homepage navigation or
refresh uses the current online app; cached Charts navigation remains available
offline. This prevents an older worker from holding the dashboard on a build that
does not show current assignments. Downloaded service/audio data is not cleared.

## Kubernetes and hosted deployments

See the [public Helm chart](charts/epsilon/README.md) for single-replica Kubernetes deployment and the [storage and operations guide](docs/storage-operations.md) for S3, quotas, administrator initialization, and backup integration. Docker Compose remains supported with its existing defaults.
