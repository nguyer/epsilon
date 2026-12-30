# Epsilon for Android

The Kotlin host loads the server’s React interface at the Epsilon home page (`/`) and provides USB and Bluetooth MIDI. It requires Android 12 or later, a current Android System WebView and an HTTPS Epsilon server running the matching web frontend.

## Try it on a phone

From the repository root, run `pnpm install --frozen-lockfile` and `pnpm build:switcher` before building. This generates the account switcher, font license and shared offline interface in the native assets directory. Repeat after changing the web interface.

1. Open this folder as a project in Android Studio, or use the included Gradle wrapper with JDK 17 or 21 and Android SDK 35. For a WSL checkout and Windows Android Studio, copy both `apps/android` and `apps/native-audio` onto a local Windows drive as sibling folders. Install NDK 28.2.13676358 in SDK Manager.
2. Enable Developer options and USB debugging on the phone. Unlock it, connect a data cable, and accept the authorization prompt. Run the debug configuration in Android Studio or use the commands below.
3. Enter your trusted server hostname without a path and sign in. The app stores the server and uses its own WebView cookies and storage. Use Android Back at the root of the browsing history to change servers.
4. Charts starts MIDI automatically. Attach a USB MIDI device or put the pedal into Bluetooth MIDI mode, open **Charts → Settings → Foot pedals → Connect Bluetooth MIDI device**, allow Nearby devices and select the pedal. The scan filters for the standard Bluetooth MIDI service.
5. Use **Learn** to map each switch, then test page turns and transport. Inputs refresh when Android adds or removes devices. Reopen the Bluetooth picker if Android disconnects the pedal. Keyboard-mode pedals continue to use the existing keyboard controls.

From this directory on Windows, with one USB phone connected, run

```powershell
.\gradlew.bat testDebugUnitTest lintDebug assembleDebug
adb -d install -r .\build\outputs\apk\debug\Epsilon-debug.apk
adb -d shell am start -n stream.opendev.epsilon.debug/stream.opendev.epsilon.MainActivity
```

On Linux or macOS use `./gradlew` and forward slashes. Debug builds are signed locally. Keep the same debug keystore for updates that preserve local data.

## Shared platform contract

The server frontend detects capabilities in [platform](../admin/src/platform/index.ts). WebKit and Android implement the same versioned `epsilonMidiV1` commands (`start`, `pair`, `stop`) with a per-session UUID. Android uses an origin-scoped WebMessageListener with request IDs and replies. WebKit provides native promise replies. Both deliver input lists and byte messages through the shared session listener. The browser falls back to Web MIDI where available.

Only the selected HTTPS origin’s main frame can issue commands. Backgrounding suppresses MIDI input and cancels diagnostic tones. Existing native tracks and pads continue through the app switcher using a media playback service. Navigating away or switching accounts closes the mixer. The web view still supplies audio data, so playback can run out of buffered audio if Android suspends it.

## Saved accounts

Select **Change server** on the native sign-in screen or **Switch accounts** in the user menu. Select **Add account** and enter the HTTPS address, even for another user on the same server. Tap a saved row to switch back. Use the sign-out icon on the right while connected to end just that session. The switcher keeps names and small profile images on the device until sign-out.

Saved sessions are accessible to anyone using the unlocked app. Signing in with **Remember me** extends the normal server session lifetime. Additional profiles have independent cookies, settings and offline downloads.

On Android, **Add account** requires [multiple WebView profiles](<https://developer.android.com/reference/androidx/webkit/WebViewCompat#setProfile(android.webkit.WebView,java.lang.String)>). Update Android System WebView if it is missing.

## Native playback

With matching web and native builds, use the normal playback bar and mixer in Charts and Slides. The [shared mixer](../native-audio/README.md) handles routing, volume, mute, solo, meters and fades. Connect the interface before starting playback. If you unplug it, check the route before pressing Play again.

## USB audio diagnostics

Connect an interface and open **Charts → Settings → Audio → USB audio diagnostics** in the native app. Use the updated web frontend and native binary together. Android lists USB output devices. On iPad, select the USB interface as the active system output first.

Lower the monitoring volume and mute any live feeds. Tap a numbered output to send a 440 Hz tone for 750 ms at approximately −26 dBFS with short fades. Check the physical output meters or headphones for signal on that channel alone. The buttons reflect channels reported by the operating system. A successful test request cannot rule out downmixing by the system or interface. These tests leave saved mixer assignments unchanged.

### Preview a WAV multitrack

Rebuild the native app and update the web frontend. Pause a WAV multitrack in Charts, seek to an audible passage and open **Settings → Audio → USB audio diagnostics**. Tap **Preview WAV mix from playhead (3 s)**. Lower your interface volume first. Music can be much louder than the test tone.

This preview uses the shared native mixer and the current Charts mix, including preferred routes, master volume, arrangement trim, mute and solo. Use **Default audio outputs** to assign channels beyond the browser's stereo pair. The preview refuses unavailable routes. It supports mono and stereo WAV stems and USB devices reporting 8–96 kHz, up to 32 outputs. Stop the preview or leave Audio settings to cancel. Stop regular playback and pads before running diagnostics.

## Offline startup

After signing in online, fully close the app and reopen it in airplane mode. For a saved account, Epsilon loads the bundled interface if the selected server is unreachable, returns a gateway or server error, or fails to start the interface within four seconds. The bundled interface uses the same HTTPS origin and account profile. If it cannot start, select **Retry** or **Change server**. The normal offline sign-in checks still apply. Online launches use the server interface. The fallback updates with the APK.

## Offline storage

Matching app and server builds use [native offline storage](../../docs/native-storage.md) for downloaded content and preferences. After upgrading, open the app online and download the services and tracks you want on this device.

## Background sync

Use a matching Epsilon web build and native app. Sign in, open **Settings → Storage**, and check **Background sync**. It defaults to on. The timestamp shows the last completed background pass for this account. Check the service’s sync menu for outstanding conflicts and actual offline readiness.

Only the selected profile participates. A scheduled pass uses that profile’s HTTPS session, checks the signed-in user against the saved identity, and processes queued assignments, service edits, slide edits and chart changes. It applies the same upcoming-service filters, pins and audio settings as the foreground app. A missing or expired session requires opening the app to sign in again. Automatic audio remains opt-in. Switching off background sync leaves foreground sync enabled.

Android job 2701 requests an hourly run with network access, sufficient battery and storage. Android controls the actual start time. The worker exits if the app is visible. See [JobScheduler periodic jobs](<https://developer.android.com/reference/android/app/job/JobInfo.Builder#setPeriodic(long)>).

To exercise a debug build, sign in, press Home, and run the following command on the development machine.

```sh
adb shell cmd jobscheduler run -f stream.opendev.epsilon.debug 2701
```

Give the job time to complete before reopening Epsilon. Opening the app ends the background session. Check **Settings → Storage** for the timestamp. Turn off networking and open a downloaded service to check the cached content.

## Local slide control

After building the current app and web interface, open Slides and use **Presentation control** to host or join a nearby presentation. The presenting device needs the service downloaded before going offline. Native devices can discover each other on the LAN. Browser controllers use the same Epsilon server for discovery and need a direct network path to the presenter. See the [pairing and test steps](../../docs/development.md#local-slide-control).

## Presentation video

On a device assigned to Live View, Slides can play local MP4, MOV, M4V and WebM files through Android MediaPlayer. Codec support depends on the device. The player uses the current account's cached file and falls back to the web player if native preparation fails. Background loops and controller previews still use the web player.

For a shared presentation, wait for the devices to report Ready, then take a video slide live. The Android player prepares a frame and schedules playback against the shared start. Pause, seek, resume and stop follow the controller. Muting uses the device's presentation audio role. Android learns separate timing estimates for future starts, quick restarts, seeks, and short and long pauses.
