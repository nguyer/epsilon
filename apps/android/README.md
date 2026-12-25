# Epsilon for Android

The Kotlin host loads the server’s React interface at the Epsilon home page (`/`) and provides USB and Bluetooth MIDI. It requires Android 12 or later, a current Android System WebView and an HTTPS Epsilon server running the matching web frontend. Audio playback and routing still use the web engine.

## Try it on a phone

From the repository root, run `pnpm install --frozen-lockfile` and `pnpm build:switcher` before building. This generates the local React screen and its font license in the native assets directory. Repeat after changing the shared switcher.

1. Open this folder as a project in Android Studio, or use the included Gradle wrapper with JDK 17 or 21 and Android SDK 35. For a WSL checkout and Windows Android Studio, copy this folder onto a local Windows drive first.
2. Enable Developer options and USB debugging on the phone. Unlock it, connect a data cable, and accept the authorization prompt. Run the debug configuration in Android Studio or use the commands below.
3. Enter your trusted server hostname without a path and sign in. The app stores the server and uses its own WebView cookies and storage. Use Android Back at the root of the browsing history to change servers.
4. In **Charts → Settings → Foot pedals**, tap **Enable MIDI**. Attach a USB MIDI device or put the pedal into Bluetooth MIDI mode, tap **Connect Bluetooth MIDI device**, allow Nearby devices and select the pedal. The scan filters for the standard Bluetooth MIDI service.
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

Only the selected HTTPS origin’s main frame can issue commands. Backgrounding suppresses input and page navigation closes the session. No native audio engine or separate native download cache is included.

## Saved accounts

Select **Change server** on the native sign-in screen or **Switch accounts** in the user menu. Select **Add account** and enter the HTTPS address, even for another user on the same server. Tap a saved row to switch back. Use the sign-out icon on the right while connected to end just that session. The switcher keeps names and small profile images on the device until sign-out.

Saved sessions are accessible to anyone using the unlocked app. Signing in with **Remember me** extends the normal server session lifetime. Additional profiles have independent cookies, settings and offline downloads.

On Android, **Add account** requires [multiple WebView profiles](<https://developer.android.com/reference/androidx/webkit/WebViewCompat#setProfile(android.webkit.WebView,java.lang.String)>). Update Android System WebView if it is missing.

## USB audio diagnostics

Connect an interface and open **Charts → Settings → Audio → USB audio diagnostics** in the native app. Use the updated web frontend and native binary together. Android lists USB output devices. On iPad, select the USB interface as the active system output first.

Lower the monitoring volume and mute any live feeds. Tap a numbered output to send a 440 Hz tone for 750 ms at approximately −26 dBFS with short fades. Check the physical output meters or headphones for signal on that channel alone. The buttons reflect channels reported by the operating system. A successful test request cannot rule out downmixing by the system or interface. These tests leave saved mixer assignments unchanged.
