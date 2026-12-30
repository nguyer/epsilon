# Epsilon on iPad

This iPadOS 17+ app opens the Epsilon home page on your own HTTPS server. Deploy the **web frontend from this branch** to that server before testing. The Swift host supplies Bluetooth and USB MIDI via CoreMIDI. Charts handles learning, saved bindings and playback. Safari and the installed PWA continue to use their existing browser inputs.

## Test on your iPad

1. Install a signed build using one of the methods below. Enter your trusted server hostname, such as your Tailscale HTTPS hostname, without a path. Sign in again here. The app has its own persistent website storage, separate from Safari. To switch hosts later, turn on **Change server** in iPad Settings under Epsilon and reopen the app.
2. Put the pedal in Bluetooth **MIDI** mode. In Charts open **Settings → Foot pedals → Connect Bluetooth MIDI device**. Allow Bluetooth and connect the pedal in [Apple’s picker](https://developer.apple.com/documentation/coreaudiokit/cabtmidicentralviewcontroller). Charts starts MIDI automatically, including for wired USB devices.
3. Choose a MIDI input or leave all inputs enabled. Tap **Learn** for next page and press and release one switch. Repeat for previous page, song changes or playback. Try one press, a held switch and two quick presses. Note, control change and program change messages are supported.
4. Close settings and check the actions in a multi-page chart. Test transport with a song that has audio. Disconnect and reconnect the pedal, then background and return to Charts. Inputs refresh automatically. If needed, reconnect Bluetooth through the picker.

Only the selected server’s main frame can request MIDI. Input stops on navigation and commands are suppressed while the app is inactive or the pairing sheet is open. The bridge has no MIDI output or SysEx support.

## TestFlight from GitHub Actions

The **iPad** workflow checks MIDI and URL handling, builds a simulator archive and compiles for a physical iPad. The unsigned simulator ZIP cannot be installed on an iPad. Pushes and pull requests never sign or upload builds.

To use [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/) without a local Mac, use an Apple Developer Program team and the following one-time setup.

1. Register a unique explicit iOS App ID in Apple Developer and create the matching app in App Store Connect. Create an Apple Distribution certificate and an App Store Connect distribution provisioning profile for that ID and certificate. Export the certificate **with its private key** as a password-protected P12.
2. Create an App Store Connect team API key with permission to [upload builds](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/). Keep the downloaded P8 private.
3. In GitHub **Settings → Environments**, create a protected environment named `testflight`, allow the protected `main` branch for manual uploads and protected preview tags if [tagged uploads](../../docs/previews.md) are enabled, and configure a required reviewer. Review the workflow and signing script before approving a run. Store credentials only in environment secrets.

| Environment variable | Value                            |
| -------------------- | -------------------------------- |
| IOS_BUNDLE_ID        | The registered bundle identifier |
| IOS_TEAM_ID          | Apple Developer team ID          |

| Environment secret | Value                                       |
| ------------------ | ------------------------------------------- |
| IOS_P12_BASE64     | Base64 of the distribution P12              |
| IOS_P12_PASSWORD   | P12 export password                         |
| IOS_PROFILE_BASE64 | Base64 of the matching mobileprovision file |
| ASC_KEY_ID         | App Store Connect API key ID                |
| ASC_ISSUER_ID      | App Store Connect issuer ID                 |
| ASC_PRIVATE_KEY    | Full P8 text including header and footer    |

PowerShell can copy a file’s Base64 value directly to the clipboard. Repeat for the profile, then clear the clipboard.

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path .\distribution.p12).Path)) | Set-Clipboard
```

Once the workflow is on `main`, choose **Actions → iPad → Run workflow**, select `main`, check **Sign and upload to TestFlight** and approve the protected job. After Apple processes the build, complete any compliance questions, add the build and your App Store Connect user to an internal testing group, and accept the invitation in TestFlight on the iPad. This does not publish an App Store release.

## Local Xcode alternative

On a Mac with Xcode, from the repository root run

```sh
brew install xcodegen
pnpm install --frozen-lockfile
pnpm build:switcher
cd apps/ios
python3 configure.py
xcodegen generate
open Epsilon.xcodeproj
```

Select your signing team and a unique bundle identifier in Signing & Capabilities. Connect and trust your iPad, enable Developer Mode, select it as the destination and run. A Personal Team can be used for short-lived local testing. Regenerating the project resets signing edits.

## Wireless deployment from Windows (WSL)

First run the app from Xcode on the Mac with automatic signing, then verify that Xcode still sees the unlocked iPad after disconnecting USB. Leave the Mac signed in with its login keychain unlocked. The Mac needs Xcode, XcodeGen and Python 3. The workstation needs Node 24, pnpm, Git, tar and a working SSH login to the Mac.

In the workstation checkout, run `pnpm install --frozen-lockfile` once. Create `.env.ios.local` in the repository root. This file is ignored by Git. Do not store passwords or signing credentials in it.

```dotenv
IOS_SSH_HOST=user@mac-hostname
IOS_MAC_PROJECT=path/to/checkout/apps/ios/Epsilon.xcodeproj
```

The project path is absolute or relative to the remote home directory. For a specific identity, set `IOS_SSH_KEY` to the path of your private key (for example, `~/.ssh/id_ed25519`). Use an SSH config alias for a custom port. By default the command selects the only connected iPad. If more than one is connected, set `IOS_DEVICE` to the name or identifier from `xcrun devicectl list devices` on the Mac. Set `IOS_BOUND_HOST` only if you want the single-server build described below.

From the repository root in WSL:

```sh
pnpm ios:deploy --check
pnpm ios:deploy
```

The check lists devices and reads the Debug signing settings without installing anything. Deployment builds the account switcher and offline interface locally and transfers the working iPad sources, including uncommitted edits, over SSH. It generates and signs a temporary Debug project on the Mac, installs over the existing app using its bundle ID, and relaunches it. This interrupts playback. The Mac checkout is only used to look up signing settings. Deploy changes to the server-hosted web interface separately.

If Xcode reports `User interaction is not allowed` or `errSecInternalComponent`, run `pnpm ios:deploy --unlock` in an interactive terminal. This stages the archive over SSH, then runs macOS’s `security unlock-keychain` in the same terminal session as the build. Enter the Mac login keychain password at the system prompt. To request this on every deploy, set `IOS_UNLOCK_KEYCHAIN=true` in the local file. Never put passwords in that file. If signing still fails, run the project on the Mac in Xcode to check for signing prompts.

If SSH reports that a hardware key is unavailable, connect it to WSL or configure another SSH identity in WSL.

## Offline testing

For a single-server build, set the optional repository Actions variable `IOS_BOUND_HOST` (or export it before running configure.py) to one public hostname without scheme, port or path. It is embedded in the build and restricts setup to that host on HTTPS port 443. Leave it unset for a configurable server. Avoid exposing private hostnames in public artifacts.

Both configurable and bound builds include an offline copy of the interface. For a saved account, WebKit loads this copy if the server cannot be reached, returns a gateway or server error, or fails to start the interface within four seconds. It uses the selected server's HTTPS origin and the same account profile. If the bundled interface cannot start, use **Retry** or **Change server**. The normal sign-in checks still apply. The fallback interface updates with the native build. Online launches continue to use the server's interface.

Sign in online first, open a service and let the downloads finish. Save audio separately if needed. Disable Wi-Fi, fully quit the app and reopen it. Check the home page, Charts, PDFs and playback before relying on them live. Downloaded content and preferences use [native offline storage](../../docs/native-storage.md).

## Saved accounts

Select **Change server** on the native sign-in screen or **Switch accounts** in the user menu. Select **Add account** and enter the HTTPS address, even for another user on the same server. Tap a saved row to switch back. Use the sign-out icon on the right while connected to end just that session. The switcher keeps names and small profile images on the device until sign-out.

Saved sessions are accessible to anyone using the unlocked app. Signing in with **Remember me** extends the normal server session lifetime. Additional profiles have independent cookies, settings and offline downloads.

On iPad, each additional account uses a [persistent WebKit data store](<https://developer.apple.com/documentation/webkit/wkwebsitedatastore/init(foridentifier:)>). Single-server builds allow additional accounts only on their configured server.

## Native playback

With matching web and native builds, use the normal playback bar and mixer in Charts and Slides. The [shared mixer](../native-audio/README.md) handles routing, volume, mute, solo, meters and fades. Connect the interface before starting playback. If you unplug it, check the route before pressing Play again.

## USB audio diagnostics

Connect an interface and open **Charts → Settings → Audio → USB audio diagnostics** in the native app. Use the updated web frontend and native binary together. Android lists USB output devices. On iPad, select the USB interface as the active system output first.

Lower the monitoring volume and mute any live feeds. Tap a numbered output to send a 440 Hz tone for 750 ms at approximately −26 dBFS with short fades. Check the physical output meters or headphones for signal on that channel alone. The buttons reflect channels reported by the operating system. A successful test request cannot rule out downmixing by the system or interface. These tests leave saved mixer assignments unchanged.

### Preview a WAV multitrack

Rebuild the native app and update the web frontend. Pause a WAV multitrack in Charts, seek to an audible passage and open **Settings → Audio → USB audio diagnostics**. Tap **Preview WAV mix from playhead (3 s)**. Lower your interface volume first. Music can be much louder than the test tone.

This preview uses the shared native mixer and the current Charts mix, including preferred routes, master volume, arrangement trim, mute and solo. Use **Default audio outputs** to assign channels beyond the browser's stereo pair. The preview refuses unavailable routes. It supports mono and stereo WAV stems and USB devices reporting 8–96 kHz, up to 32 outputs. Stop the preview or leave Audio settings to cancel. Stop regular playback and pads before running diagnostics.

## Background sync

Use a matching Epsilon web build and native app. Sign in, open **Settings → Storage**, and check **Background sync**. It defaults to on. The timestamp shows the last completed background pass for this account. Check the service’s sync menu for outstanding conflicts and actual offline readiness.

Only the selected profile participates. A scheduled pass uses that profile’s HTTPS session, checks the signed-in user against the saved identity, and processes queued assignments, service edits, slide edits and chart changes. It applies the same upcoming-service filters, pins and audio settings as the foreground app. A missing or expired session requires opening the app to sign in again. Automatic audio remains opt-in. Switching off background sync leaves foreground sync enabled.

Epsilon requests a network-connected [BGProcessingTask](https://developer.apple.com/documentation/backgroundtasks/bgprocessingtask) with an earliest start one hour after scheduling. iPadOS decides when to run it and may interrupt it. The task uses an isolated, offscreen WebKit view with the selected account’s website data store. The app stops this task when a scene returns to the foreground.

Regenerate the project with `configure.py` and XcodeGen when building manually. The deployment script does this automatically. Sign in, return to the Home Screen and leave the app in the background. Check **Settings → Storage** for a completed background pass before testing offline. Use **Download everything** in the service sync menu for a time-sensitive download.

## Local slide control

After building the current app and web interface, open Slides and use **Presentation control** to host or join a nearby presentation. The presenting device needs the service downloaded before going offline. Native devices can discover each other on the LAN. Browser controllers use the same Epsilon server for discovery and need a direct network path to the presenter. See the [pairing and test steps](../../docs/development.md#local-slide-control).
