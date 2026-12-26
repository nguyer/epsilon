# Native offline storage

Update both the Epsilon server frontend and the Android or iPad app. Sign in online and reopen your services. Charts and Slides populate their caches automatically. Use the download menu to save audio, including enabled pads. Review individual items in **Settings → Storage**.

## Upgrading a debug build

The native cache starts empty. There is no import from IndexedDB or browser local storage. Before upgrading, reconnect to sync pending changes, including annotations and transpositions. Clear old downloads in the previous version if you need to reclaim the space. Installing an update leaves the old WebView data in place. It can still contribute to the WebView storage estimate.

## What is stored

- Chart service snapshots, practice arrangements, ChordPro, PDF files, annotations and pending changes.
- Slide presentations, playback catalogs, backgrounds, media, fonts, generated thumbnails and local output checkpoints.
- Audio ranges, completion status and grouping information for tracks and pads.
- Persistent settings, pedal mappings and the offline account summary. Sign-out removes the offline identity. Passwords and session tokens are excluded from the summary.

The wrapper scopes files to the configured server and account profile under Android’s no-backup directory or iOS Application Support with backups excluded. The WebView owns cookies, session-only state and the service worker's application shell. An offline cold start still requires a working shell. On iPad, see [bound builds](../apps/ios/README.md#offline-testing).

## Implementation

The main frame exposes the versioned `epsilonStorageV1` bridge on the configured origin. Only named collections and opaque file identifiers are accepted. Dedicated download workers use private message ports to reach it. Browsers, installed PWAs and older wrappers continue using the existing web stores.

The shared frontend writes binary data in chunks of up to 384 KiB. Each host stages writes and renames completed files before publishing the updated JSON index. Audio has a separate index per file. Shared presentation assets are retained while referenced. Removing a cached item leaves the server copy untouched.

The native mixer continues to receive audio from the shared player. Large media still crosses the WebView bridge during playback or preparation. The storage total combines native file sizes with the WebView's origin usage estimate when available.

## Device checks

1. Download a service with a PDF, a video background and a multitrack with an enabled pad.
2. Turn off networking. Reopen Charts, seek within the track, change the pad and open the PDF. Open Slides and check the background and thumbnail.
3. Change an annotation and a preference. Restart the app and check that both persist. Reconnect to verify synchronization.
4. Switch accounts, verify isolation, then clear a single download and check the other items.
