# Preview releases

Use [GitHub Releases](https://github.com/nguyer/epsilon/releases) to find builds marked **Pre-release**. Pick the same tag for the server and the apps. Online clients load the interface from their server. The native apps also carry the matching offline interface. Back up your database and media before upgrading a server.

## Install a preview

- **Server** — follow the [Compose instructions](docker-images.md) from the tagged checkout. Set `EPSILON_IMAGE` in `.env.images` to the image shown in the release, for example `ghcr.io/nguyer/epsilon:v0.1.0-preview.1`. For a pinned digest, use the entire line in `server-image.txt`. The image supports AMD64 and ARM64.
- **Windows x64** — close Epsilon and run the Setup executable. It installs for the current user, adds a Start menu shortcut and offers a desktop shortcut. Run a newer installer to upgrade. Uninstall through Windows Settings. The installer leaves the user profile and downloads in place. Windows may warn about the unsigned publisher.
- **Android** — use the signed APK on Android 12 or newer. Allow installation from your browser if prompted. The preview can coexist with a debug build. Install newer previews over the previous preview to retain accounts and downloads.
- **iPad** — use TestFlight when the project has opened a testing group. The ZIP is for an iPad simulator on a Mac. It cannot be installed on an iPad. Until TestFlight is available, use the web app or [build from the tagged source in Xcode](../apps/ios/README.md).

### Verify a download

The release links to its source commit and Actions run. With the [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify), check that the downloaded file and the image came from the expected repository and tag. For standard releases use the release tag as the source ref. The first preview used a [recovery workflow](https://github.com/nguyer/epsilon/actions/runs/52821921944) on main that checked out the original tagged commit for all three apps. For this preview, verify against the exact recovery workflow commit as shown below.

```sh
gh attestation verify Epsilon-0.1.0-preview.1-Windows-x64-Setup.exe --repo nguyer/epsilon --source-ref refs/heads/main --source-digest 26f4df4da1541eff56bcbbc4b3ea9fba9b272bd7
gh attestation verify oci://ghcr.io/nguyer/epsilon:v0.1.0-preview.1 --repo nguyer/epsilon --source-ref refs/heads/main --source-digest 26f4df4da1541eff56bcbbc4b3ea9fba9b272bd7
```

Download all the release assets into an empty directory and run `sha256sum -c SHA256SUMS` to check the file contents. GitHub provenance and Windows publisher signing are separate checks.

## Maintainers

### Rehearse without publishing

After the workflows land on the default branch, run **Actions → Preview release → Run workflow** on the desired commit's branch. Use a version such as `v0.1.0-preview.1`. This builds and tests the Windows installer, unsigned Android release APK and iPad simulator app on GitHub runners. It also compiles for physical iPads. Download the temporary artifacts from the workflow run. A rehearsal uses no signing keys, creates no tag or release, and leaves the registry untouched. Ordinary **Checks** runs cover the server.

### Configure signing once

Protect the `v*` tag namespace against unauthorized creation, updates and deletion. Restrict signing environments to trusted preview tags and require review before granting access. A tag selects the workflow code too. Review the commit before granting access to secrets.

**Android** requires the same release key for every update. Generate it once on a trusted machine outside the checkout, with a JDK installed. Skip generation if you have an existing signing key. Keep an encrypted backup of the keystore and passwords. Losing the key prevents updates to installed APKs.

```sh
umask 077
keytool -genkeypair -keystore epsilon.jks -storetype JKS -alias epsilon -keyalg RSA -keysize 4096 -validity 10000
```

Create the GitHub environment `android-preview` and set the following environment secrets. With the GitHub CLI signed in, these commands send the keystore directly and prompt for both passwords. Substitute your fork's repository if needed.

```sh
export GH_REPO=nguyer/epsilon
base64 < epsilon.jks | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64 --env android-preview
gh secret set ANDROID_KEY_ALIAS --env android-preview --body epsilon
gh secret set ANDROID_KEYSTORE_PASSWORD --env android-preview
gh secret set ANDROID_KEY_PASSWORD --env android-preview
```

If you accepted the keystore password for the key, use it for both passwords. Only the signing step receives these values. A tagged release stops if signing fails.

**iOS** uploads are optional. Follow the [TestFlight signing instructions](../apps/ios/README.md). Allow protected preview tags in the `testflight` environment alongside any authorized manual builds on main. Set the repository variable `PREVIEW_TESTFLIGHT=true` when ready. The workflow submits the signed archive to Apple and never publishes a signed IPA to GitHub. Manage review and tester access in App Store Connect.

### Publish

Choose a reviewed commit on main with green checks. Increment the preview number on each release. Each numeric version component is 0–99 and the preview number is 1–999. A tag such as `v0.1.0-preview.1` gives Windows version `0.1.0.1`, Android version name `0.1.0-preview.1` and code `100001`, and iOS marketing version `0.1.0` with the preview number and run attempt as the TestFlight build number.

```sh
git tag -a v0.1.0-preview.1 <reviewed-commit> -m "Epsilon 0.1.0 preview 1"
git push origin refs/tags/v0.1.0-preview.1
```

**Checks** tests and promotes the two server architectures, then calls **Preview release** for the same commit. GitHub Actions builds the native apps from source. Once all required jobs pass, it attests the files and image digest and creates a prerelease with generated notes. The preview does not move `edge` or become the latest stable release. No locally built files are uploaded.

If an app job fails, the versioned server image may already exist. Correct environment issues and rerun failed jobs on the original run. For source changes, issue a new tag. Never move a published tag.
