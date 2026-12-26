"""Mac side of pnpm ios:deploy. Invoked over SSH with a source tar on stdin."""

from collections import deque
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile


def run(*args, capture=False):
    result = subprocess.run(args, check=True, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE if capture else None, text=True)
    return result.stdout


def build(*args):
    # Keep successful builds quiet without losing the codesign diagnostics.
    with subprocess.Popen(["xcodebuild", *args], stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, errors="replace") as process:
        tail = deque(maxlen=30)
        signing = []
        for line in process.stdout:
            tail.append(line)
            if line.startswith("CodeSign "):
                signing = [line]
            elif signing and len(signing) < 16:
                signing.append(line)
        if process.wait():
            if signing and signing[0] not in tail:
                sys.stderr.writelines(signing)
            sys.stderr.writelines(tail)
            raise subprocess.CalledProcessError(process.returncode, process.args)


def choose_ipad(devices, requested):
    candidates = []
    connected = []
    for device in devices:
        hardware = device.get("hardwareProperties", {})
        connection = device.get("connectionProperties", {})
        if hardware.get("deviceType") != "iPad" or connection.get("pairingState") != "paired":
            continue
        name = device.get("deviceProperties", {}).get("name")
        if requested and requested not in (name, device["identifier"], hardware.get("udid")):
            continue
        if connection.get("tunnelState") == "connected":
            connected.append(device)
        elif connection.get("transportType") in ("localNetwork", "wired") and connection.get("potentialHostnames"):
            candidates.append(device)
    candidates = connected or candidates
    if len(candidates) != 1:
        sys.exit("Expected one reachable paired iPad. Unlock it and check Xcode's device list. "
                 "If multiple iPads are available, set IOS_DEVICE in .env.ios.local.")
    return candidates[0]


def deploy(work, mode, project, requested, host, archive):
    if archive:
        with open(archive, "rb") as source:
            os.unlink(archive)
            subprocess.run(["tar", "-xf", "-"], stdin=source, check=True)
        print("Unlock the Mac's default signing keychain for this SSH session.", flush=True)
        subprocess.run(["/usr/bin/security", "unlock-keychain"], check=True)
    os.environ["PATH"] += ":/opt/homebrew/bin:/usr/local/bin"
    project = Path.home() / Path(project).expanduser()
    if not (project / "project.pbxproj").is_file():
        sys.exit("Set IOS_MAC_PROJECT to the working Epsilon.xcodeproj on the Mac.")
    if not shutil.which("xcodegen"):
        sys.exit("Install XcodeGen on the Mac with brew install xcodegen.")
    run("xcodebuild", "-version")
    run("xcrun", "devicectl", "list", "devices", "--json-output", "devices.json")
    devices = json.loads(Path("devices.json").read_text())["result"]["devices"]
    ipad = choose_ipad(devices, requested)
    destination = "platform=iOS,id=" + ipad["hardwareProperties"]["udid"]
    settings = json.loads(run("xcodebuild", "-project", project, "-scheme", "Epsilon",
                              "-configuration", "Debug", "-destination", destination,
                              "-showBuildSettings", "-json", capture=True))
    values = next(entry["buildSettings"] for entry in settings if entry["target"] == "Epsilon")
    team = values.get("DEVELOPMENT_TEAM")
    bundle = values.get("PRODUCT_BUNDLE_IDENTIFIER")
    if not team or not bundle:
        sys.exit("Set a signing team and bundle ID in the Mac's Epsilon project first.")
    print("Found the selected iPad and the existing Debug signing settings.", flush=True)
    if mode == "check":
        return

    if not archive:
        subprocess.run(["tar", "-xf", "-"], check=True)
    os.chdir(work / "ios")
    os.environ["IOS_BOUND_HOST"] = host
    run(sys.executable, "configure.py")
    run("xcodegen", "generate")
    print("Building signed Epsilon app…", flush=True)
    build("-project", "Epsilon.xcodeproj", "-scheme", "Epsilon",
        "-configuration", "Debug", "-destination", destination, "-derivedDataPath", work / "build",
        "-allowProvisioningUpdates", "DEVELOPMENT_TEAM=" + team,
        "PRODUCT_BUNDLE_IDENTIFIER=" + bundle, "build")
    app = work / "build/Build/Products/Debug-iphoneos/Epsilon.app"
    with (app / "Info.plist").open("rb") as info:
        if plistlib.load(info)["CFBundleIdentifier"] != bundle:
            sys.exit("The built app does not match the configured bundle ID.")
    target = ["xcrun", "devicectl", "device"]
    run(*target, "install", "app", "--device", ipad["identifier"], app)
    run(*target, "process", "launch", "--device", ipad["identifier"], "--terminate-existing", bundle)


if __name__ == "__main__":
    try:
        with tempfile.TemporaryDirectory(prefix="epsilon-ios-") as folder:
            os.chdir(folder)
            deploy(Path(folder), *sys.argv[1:])
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
