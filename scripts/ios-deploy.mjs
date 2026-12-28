import { spawnSync } from "node:child_process";
import { readFileSync, lstatSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { parseEnv } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const ios = fileURLToPath(new URL("../apps/ios/", import.meta.url));
process.chdir(root);
const file = ".env.ios.local";
const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log(
    "pnpm ios:deploy [--check | --unlock]   See apps/ios/README.md for local configuration.",
  );
  process.exit(0);
}
function fail(message) {
  console.error(message);
  process.exit(1);
}
if (
  args.length &&
  (args.length !== 1 || !["--check", "--unlock"].includes(args[0]))
)
  fail("Usage: pnpm ios:deploy [--check | --unlock]");
const check = args.includes("--check");
const config = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
const host = config.IOS_SSH_HOST;
if (!host || !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(host))
  fail(
    "Set IOS_SSH_HOST to your SSH host or user@host in .env.ios.local. See apps/ios/README.md.",
  );
if (!config.IOS_MAC_PROJECT)
  fail(
    "Set IOS_MAC_PROJECT to the configured Xcode project path in .env.ios.local.",
  );
const unlock =
  !check &&
  (args.includes("--unlock") || config.IOS_UNLOCK_KEYCHAIN === "true");
if (unlock && !process.stdin.isTTY)
  fail("Keychain unlock needs an interactive terminal.");
const ssh = ["-o", "ConnectTimeout=12"];
if (!process.stdin.isTTY) ssh.push("-o", "BatchMode=yes");
if (config.IOS_SSH_KEY) {
  const key = config.IOS_SSH_KEY.replace(/^~\//, () => homedir() + "/");
  if (!existsSync(key))
    fail("IOS_SSH_KEY does not exist. Check .env.ios.local.");
  ssh.push("-i", key, "-o", "IdentitiesOnly=yes");
}
function run(command, argv, options = {}) {
  const result = spawnSync(command, argv, { stdio: "inherit", ...options });
  if (result.error) fail(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}
let input;
if (!check) {
  run(process.execPath, ["apps/admin/build-switcher.mjs"]);
  run(process.execPath, ["apps/admin/build-native-shell.mjs"]);
  const files = run(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      "Epsilon",
    ],
    { cwd: ios, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" },
  )
    .split("\0")
    .filter((name) => name && existsSync(ios + name));
  files.push(
    "Epsilon/switcher.html",
    "Epsilon/offline.html",
    "Epsilon/Inter-LICENSE.txt",
    "project.yml",
    "configure.py",
  );
  for (const name of files) {
    if (!lstatSync(ios + name).isFile())
      fail("Expected a regular file: " + name);
  }
  input = run(
    "tar",
    [
      "-cf",
      "-",
      ...Array.from(new Set(files), (name) => "ios/" + name),
      "native-audio/src/mixer.h",
      "native-audio/src/mixer.c",
      "native-audio/src/stream.c",
      "native-audio/src/stream.h",
    ],
    {
      cwd: ios + "..",
      stdio: ["ignore", "pipe", "inherit"],
      maxBuffer: 128 * 1024 * 1024,
    },
  );
}
const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
const remote = readFileSync("scripts/ios-deploy.py", "utf8");
console.log(
  check
    ? "Checking Mac and iPad…"
    : "Sending iPad sources and bundled interfaces…",
);
let archive = "";
if (unlock) {
  // Reserve the signing session's terminal for macOS's own password prompt.
  const stage = `import shutil, sys, tempfile
with tempfile.NamedTemporaryFile(prefix="epsilon-ios-", suffix=".tar", delete=False) as f:
    shutil.copyfileobj(sys.stdin.buffer, f)
    print(f.name)`;
  archive = run("ssh", ["-T", ...ssh, host, "python3 -c " + quote(stage)], {
    input,
    stdio: ["pipe", "pipe", "inherit"],
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .at(-1);
  if (!archive || !/^\/.*\/epsilon-ios-[a-zA-Z0-9_-]+\.tar$/.test(archive))
    fail("Could not stage the source archive on the Mac.");
}
const command = [
  "python3",
  "-c",
  remote,
  check ? "check" : "deploy",
  config.IOS_MAC_PROJECT,
  config.IOS_DEVICE ?? "",
  config.IOS_BOUND_HOST ?? "",
  archive,
]
  .map(quote)
  .join(" ");
run(
  "ssh",
  [unlock ? "-t" : "-T", ...ssh, host, command],
  unlock
    ? {}
    : {
        input,
        stdio: [check ? "ignore" : "pipe", "inherit", "inherit"],
      },
);
