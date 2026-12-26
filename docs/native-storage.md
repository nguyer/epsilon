# Native offline storage proposal

Start with tracks and pads on the iOS and Android debug builds. Large audio files are the best place to measure the benefit because playback already runs in native code. Keep the Storage screen, download menu and web client shared.

## First trial

1. Advertise a versioned storage capability through the native bridge. Select one backend per account session. Browsers and older builds continue using IndexedDB. Report native write failures so a single download never silently spans two stores.
2. Start with an empty native cache. No copy or conversion of old downloads is needed. Clear existing test downloads in Settings before switching builds to reclaim space, then download again. Preserve sign-in data, settings and pending offline edits.
3. Use app-private, backup-excluded files for explicitly downloaded audio and a disposable area for streaming blocks. Scope both to server origin, native account profile and authenticated user. Accept opaque resource IDs from the trusted main frame only. Resolve paths internally.
4. Implement the block and inventory operations in `apps/admin/src/audio/device-store.ts` against a native file store with a SQLite index. Track resource version, byte ranges, completion, last access and stored size. Commit ranges only after their bytes are written. Reconcile interrupted writes on startup.
5. For playback, let the native engine read available ranges directly. Keep network fetching authenticated and cancellable. Avoid moving entire audio files across the WebView bridge. Include native byte counts once alongside web storage in Settings. Release active readers before unlinking files.

## Verification and next steps

Test cold offline launch, partial downloads, seeking, pad loops and crossfades, low disk space, deletion during playback, account switching on the same server and sign-out. Compare startup time, peak memory and disk use on the phone and iPad with identical songs. Verify isolation before enabling the capability by default.

Then consider slide videos, images and PDFs. Keep a reference index for shared assets, preserve the two-week expiry and provide a way for the renderer to read local ranges. Keep the offline application shell and pending edits in web storage until offline startup and synchronization have independent native paths.
