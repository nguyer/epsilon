"""Generate the iPad Info.plist before running XcodeGen."""
import os
import plistlib
import re

info = {
    "CFBundleDisplayName": "Epsilon",
    "CFBundleName": "$(PRODUCT_NAME)",
    "CFBundleIdentifier": "$(PRODUCT_BUNDLE_IDENTIFIER)",
    "CFBundleExecutable": "$(EXECUTABLE_NAME)",
    "CFBundlePackageType": "APPL",
    "CFBundleInfoDictionaryVersion": "6.0",
    "CFBundleDevelopmentRegion": "en",
    "CFBundleShortVersionString": "$(MARKETING_VERSION)",
    "CFBundleVersion": "$(CURRENT_PROJECT_VERSION)",
    "LSRequiresIPhoneOS": True,
    "UIBackgroundModes": ["audio", "processing"],
    "BGTaskSchedulerPermittedIdentifiers": ["$(PRODUCT_BUNDLE_IDENTIFIER).prepare"],
    "UILaunchScreen": {},
    "UIApplicationSceneManifest": {"UIApplicationSupportsMultipleScenes": False},
    "UISupportedInterfaceOrientations~ipad": [
        "UIInterfaceOrientation" + orientation
        for orientation in ("Portrait", "PortraitUpsideDown", "LandscapeLeft", "LandscapeRight")
    ],
    "NSBluetoothAlwaysUsageDescription": "Connect MIDI foot pedals to control Charts.",
    "NSBonjourServices": ["_epsilon-slides._tcp"],
    "NSLocalNetworkUsageDescription": "Connect to your Epsilon server and control nearby slide presentations.",
}
host = os.environ.get("IOS_BOUND_HOST", "").strip().lower()
if host:
    if not re.fullmatch(r"[a-z0-9.-]+", host):
        raise SystemExit("IOS_BOUND_HOST must be a hostname without a scheme, port or path")
    info["WKAppBoundDomains"] = [host]
with open("Info.plist", "wb") as output:
    plistlib.dump(info, output)
