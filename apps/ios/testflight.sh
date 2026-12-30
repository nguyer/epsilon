#!/bin/bash
# Only run on the disposable, protected TestFlight runner.
set -euo pipefail
umask 077
: "${IOS_BUNDLE_ID:?}" "${IOS_TEAM_ID:?}" "${IOS_P12_BASE64:?}" "${IOS_P12_PASSWORD:?}"
: "${IOS_PROFILE_BASE64:?}" "${ASC_KEY_ID:?}" "${ASC_ISSUER_ID:?}" "${ASC_PRIVATE_KEY:?}"
[[ "$ASC_KEY_ID" =~ ^[A-Za-z0-9]+$ ]]
tmp=$(mktemp -d "$RUNNER_TEMP/epsilon.XXXXXX")
keychain="$tmp/signing.keychain-db"
password=$(openssl rand -hex 32)
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
keys="$HOME/.appstoreconnect/private_keys"
mkdir -p "$profiles" "$keys"
key="$keys/AuthKey_$ASC_KEY_ID.p8"
trap 'security delete-keychain "$keychain" 2>/dev/null || true; rm -f "$tmp/cert.p12" "$tmp/profile" "$key"' EXIT
printf '%s' "$IOS_P12_BASE64" | base64 -D > "$tmp/cert.p12"
printf '%s' "$IOS_PROFILE_BASE64" | base64 -D > "$tmp/profile"
printf '%s\n' "$ASC_PRIVATE_KEY" > "$key"
unset IOS_PROFILE_BASE64 IOS_P12_BASE64 ASC_PRIVATE_KEY
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$tmp/cert.p12" -k "$keychain" -P "$IOS_P12_PASSWORD" -T /usr/bin/codesign
unset IOS_P12_PASSWORD
security set-key-partition-list -S apple-tool:,apple: -k "$password" "$keychain" >/dev/null
security list-keychains -d user -s "$keychain"
security cms -D -i "$tmp/profile" > "$tmp/profile.plist"
uuid=$(/usr/libexec/PlistBuddy -c 'Print :UUID' "$tmp/profile.plist")
profile_name=$(/usr/libexec/PlistBuddy -c 'Print :Name' "$tmp/profile.plist")
cp "$tmp/profile" "$profiles/$uuid.mobileprovision"
python3 - "$tmp" "$uuid" <<'PY'
import os, plistlib, sys
root, profile = sys.argv[1:]
options = dict(method="app-store-connect", signingStyle="manual",
               teamID=os.environ["IOS_TEAM_ID"], signingCertificate="Apple Distribution",
               provisioningProfiles={os.environ["IOS_BUNDLE_ID"]:profile},
               manageAppVersionAndBuildNumber=False)
with open(root + "/export.plist", "wb") as file:
    plistlib.dump(options, file)
PY
version=("CURRENT_PROJECT_VERSION=$GITHUB_RUN_NUMBER.$GITHUB_RUN_ATTEMPT")
if [[ -n "${PREVIEW_VERSION:-}" ]]; then
  version=("MARKETING_VERSION=$PREVIEW_VERSION" "CURRENT_PROJECT_VERSION=${PREVIEW_BUILD:?}.$GITHUB_RUN_ATTEMPT")
fi
xcodebuild -project Epsilon.xcodeproj -scheme Epsilon -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$tmp/Epsilon.xcarchive" \
  DEVELOPMENT_TEAM="$IOS_TEAM_ID" PRODUCT_BUNDLE_IDENTIFIER="$IOS_BUNDLE_ID" \
  CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="Apple Distribution" \
  PROVISIONING_PROFILE_SPECIFIER="$profile_name" "${version[@]}" archive
xcodebuild -exportArchive -archivePath "$tmp/Epsilon.xcarchive" \
  -exportOptionsPlist "$tmp/export.plist" -exportPath "$tmp/export"
xcrun altool --upload-app --type ios --file "$tmp/export/Epsilon.ipa" \
  --apiKey "$ASC_KEY_ID" --apiIssuer "$ASC_ISSUER_ID"
