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

## Electron desktop app

Run `pnpm desktop:build` at the repository root to package the desktop app for the current platform. Use `pnpm desktop:windows` to build for Windows x64 from WSL. The first build downloads Electron. Desktop packaging runs separately from the normal web and API builds.

Windows packaging requires Visual Studio Build Tools with the Desktop development with C++ workload and the Windows SDK. The build uses the Windows C++ compiler to compile the Media Foundation helper, including when run from WSL. For cross-packaging elsewhere, set `EPSILON_VIDEO_EXE` to the path of the prebuilt x64 helper.

For synchronized video starts, open Live View on Windows and assign Live View to the iPad or Android device in the shared session. Wait for all devices to report Ready before selecting the video. Windows uses Media Foundation, iOS uses AVPlayer, and Android uses MediaPlayer. Large cached videos may require an additional local copy. Unsupported media can fall back to browser playback. Shared starts and resumes use a common cue, then playback continues at normal speed. Windows and Android learn startup timing for subsequent cues. AVPlayer schedules directly on its host clock.

On Windows, copy the entire `apps/desktop/dist/Epsilon-win32-x64` folder to a local drive and open `Epsilon.exe`. These development builds are unsigned. Quit the app before replacing the folder.

1. Run a server with the current web interface. Enter its HTTPS address, or use `http://localhost:5173` for local Vite development.
2. Sign in and open a service. Choose **Remember me** to keep the online session across restarts. Use the sync menu to check downloads before disconnecting.
3. Open **Switch accounts** in the user menu to add another login, including a second user on the same server. The keyboard shortcut is **Ctrl+Shift+A** or **Command+Shift+A**.
4. Quit, disconnect, and reopen. The app starts with the last account and uses the bundled interface when it cannot reach the server. Reconnect to sync changes. Finish syncing before signing out.

Each account has a separate Chromium session and private file directory under Electron's user data folder. On Windows this is `%APPDATA%\Epsilon`. The desktop build uses Chromium audio and the existing Epsilon sync engine while running. Rebuild the package to update its bundled offline interface.

### Local slide control

Every controller starts an independent presentation, including when two tabs open the same service. The presenter owns its live position, timers, audio and output windows. Edits to the service are still shared. Open Live View and Confidence Monitor from the controlling tab. Their links are scoped to that tab and browser profile.

Use HTTPS or localhost in a WebRTC-capable browser or PWA. Sign both devices into the same Epsilon server with Slides access for server discovery. Native apps can also discover each other without the server on the same LAN. Sign in and download the service on the presenter before going offline.

1. On the presenter, open a service and select **Presentation control** (the monitor and phone icon), then **Share this presentation**.
2. On the other device, select **Presentation control** and choose the presentation by service and host name. Discovery starts when the menu opens.
3. Compare the six digits on both screens. Approve on the presenter only if they match. The controller opens the shared presentation in Slides. Use the usual service order, thumbnails, keyboard, arrows, blackout, restore and loop controls. Double-click a thumbnail to take it live.
4. Dismiss the toolbar menu to continue presenting. Reopen it to **Disconnect** or **Stop sharing**. Changing the hosted service or leaving Slides also ends the session.

### Remote presentation outputs

On a paired device, open **Presentation control** and choose an output under **Show on this device**. Each device can display one of the host's configured live or confidence outputs, including separate livestream themes and chroma keys. Multiple devices can display the same output. The host can also open the three-dot menu beside a connected device and choose **Assign output**, then pick an output or **Controller**. The device list groups screens by output name. Phones show Devices as a full page. Use Back to return to Slides without disconnecting. Use the host or another controller to change slides. The screen follows the live cue and ignores controller shortcuts.

Tap the screen or move the pointer to reveal **Back to controller** and the fullscreen button where supported. During peer recovery the last frame stays visible. Ending the session leaves the screen black until the operator returns to the controller. Video slides follow the output mute setting. The host runs slide automation and track playback.

The host accepts up to eight simultaneous connections, including pending requests. Each controller receives the current deck and live cues independently. Approve each new controller separately. Select **Remember this device** during approval to allow automatic pairing when that controller opens Slides without a service selected. After pairing, the presenter can also choose **Remember** in the device menu to save the connection on both devices. If the controller requests this instead, the presenter must confirm. **Forget** on a connected device clears both entries. The presenter still explicitly starts hosting. A system or desktop network permission prompt may appear. With multiple remembered presenters, the first available match is selected.

The menu lists connected controllers and remembered devices by device and user name. **Disconnect** ends one connection. **Forget** for an offline device removes its local trust entry. A new manual pairing is required to restore trust. Signing identities and saved peers are scoped to the local account. A stable Bonjour UUID helps find the presenter. Both peers verify signatures over the session's DTLS fingerprints and their respective roles before automatic pairing.

The server lists opaque host IDs and exchanges WebRTC connection descriptions between authenticated Slides users on the same server process. Native clients prefer Bonjour (DNS-SD service "_epsilon-slides._tcp") and deduplicate the server listing. Native Bonjour connections stay local. Server-discovered connections use WebRTC ICE to prefer a direct path and can fall back to a configured TURN relay. An established peer connection can keep running through a server outage. Browsers need the server to establish a new connection.

Approval allows the controller to see the current presentation. The host sends the slide order, content, styles and output previews and publishes saved changes even when offline. A separate ordered data channel serves missing presentation images, videos, stills, PDF files and fonts in 16 KiB chunks. Slides reuses cached resources first. The host checks local peers before the Epsilon server, then tries internet peers. A controller connected over the internet requests missing resources from Epsilon before requesting them from the host. Files that only exist on another device can still cross a relay, so allow for bandwidth costs. Each file must be at most 2 GiB and each serialized deck or frame at most 32 MiB.

If the peer connection fails, the controller keeps its last view, pauses live controls and searches for the same host for up to three minutes. Both devices must still have the session open. The host verifies the controller's identity and temporary session grant before sharing the latest deck and live position. Completed resources stay available during recovery. Updated peers resume interrupted files at the last verified 1 MiB boundary. Older peers restart interrupted files. Missed control inputs are discarded. Leaving, disconnecting a controller or stopping hosting ends its session access. A one-time approval does not add a remembered device.

### Checking presentation readiness

Open **Presentation control** to check the host, controllers and remote outputs. **Ready** means the device has the current presentation resources, including the media and fonts for its outputs. **Downloading** shows approximate progress by resource count. **Needs attention** means a resource could not be prepared or the peer cannot report readiness. Use **Retry missing resources** on the receiving device. During a temporary connection loss, the row shows **Reconnecting**. Check the backup before relying on it.

Each device uses its own downloads first. A new slide cue or a saved offline edit reprioritizes missing files, starting with the live slide and the next two slides. Peers verify blocks with SHA-256 before retaining them and validate the existing prefix when resuming. A mismatched prefix restarts the file. Partial transfers and files supplied by a peer stay in memory for the current session. Closing the app discards them. Readiness does not test video codec support or include audio tracks.

### Presentation timing

The presenter advances the slides, including timed loops and video end actions. Controllers and remote outputs estimate the difference between their clocks and the presenter's clock using round trips over the paired control channel. They repeat this on wake and periodically while connected. A late join or reconnect receives the current cue, countdown deadline and video start times. Outputs seek to the expected playback position and use small speed corrections for minor drift. Background loops retain their start time across consecutive slides using the same video.

Transitions use the elapsed part of the cue when media becomes ready. During recovery a controller can keep displaying its most recent cue, but it waits for a presenter to advance. A successor uses the last synchronized timing snapshot. Playback is best effort, and browser autoplay rules, buffering, and sleeping devices can delay rendering.

### Changing the presenter

Update Slides on every device before joining. In **Presentation control**, open a controller’s three-dot menu. Devices displaying an output must switch back to controller mode first.

- **Hand off presentation** asks the recipient to accept once its presentation resources are ready. The current host stays in control until the recipient successfully advertises the replacement session. The former host rejoins as a controller.
- **Set as backup** designates one controller for this session. If the host disappears, use **Take over** on the backup during the three-minute recovery window. Wait for a brief network interruption to clear first. On a partitioned network the original host may still be presenting. Deliberately stopping sharing ends the session.
- Other participants look for the replacement host and rejoin with their assigned outputs. Each receives a temporary grant bound to its device key. The new host must prove its own identity. These grants do not change remembered devices. Native devices use local discovery. Browsers need server discovery to establish a new connection.

The successor runs the last received slide deck, live position and automation in memory. It can serve the media it has already received. In emergency recovery, missing media may be unavailable. Editing, server synchronization, audio playback and account credentials do not transfer. To resume editing, open the service normally.

### Connecting Slides across networks

During server-mediated pairing, clients contact the default [Cloudflare STUN endpoint](https://developers.cloudflare.com/realtime/turn/) to discover public addresses. This exposes their IP addresses to the STUN operator. STUN does not forward presentation traffic. Set `SLIDES_STUN_URLS` to a comma-separated list of your own STUN URLs or explicitly set it to an empty string to disable STUN. Leave both URL lists empty for host candidates only.

If devices can discover a presentation but cannot join across networks, run [coturn](https://github.com/coturn/coturn/blob/master/README.turnserver) separately or use a provider that supports its shared-secret REST authentication. Configure coturn with `use-auth-secret`, a realm and a strong `static-auth-secret`. Supply the same secret to the Epsilon API through your deployment's secret manager. Example settings for UDP and TLS over TCP follow.

```dotenv
SLIDES_STUN_URLS=stun:turn.example.org:3478
SLIDES_TURN_URLS=turn:turn.example.org:3478?transport=udp,turns:turn.example.org:5349?transport=tcp
SLIDES_TURN_SECRET=<same secret as coturn>
```

Expose the configured listeners and relay port range, provide a trusted certificate for TLS, and restrict relay access to internal destinations. Keep the server clocks synchronized. Epsilon gives each side of a join independent credentials valid for 12 hours. The shared secret stays on the servers. In Helm, use `slides.stunUrls`, `slides.turnUrls` and `slides.existingSecret`. The referenced Secret must have a `SLIDES_TURN_SECRET` key.

Restart the API and reload both clients. Test with one device on cellular and another on Wi-Fi. Pair normally and confirm cues work. In Chromium WebRTC internals inspect the selected candidate pair. A relay candidate on either side confirms TURN is in use. A successful direct connection alone does not test the relay.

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
- **Pedals.** Test Bluetooth keyboard mode in Charts under **Settings → Foot pedals**. Charts starts MIDI automatically through the native bridge or Web MIDI. Browser MIDI requires a secure context and permission.

## Localization

English and Spanish strings live in `packages/i18n/src`. The server default is set in System settings. An account can override it in My Account. Store new interface text in both catalogs and use placeholders for dynamic values. Keep user-authored names, chart content, and lyrics in the language provided by the user.
