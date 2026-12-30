import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { accessSync } from "node:fs";
import { preview } from "../../scripts/preview-version.mjs";
const { version, windows } = preview(process.argv[2]);
process.chdir(import.meta.dirname);
const wsl = process.platform === "linux";
const compiler =
  process.env.ISCC_PATH ||
  (wsl
    ? "/mnt/c/Program Files (x86)/Inno Setup 6/ISCC.exe"
    : join(process.env["ProgramFiles(x86)"], "Inno Setup 6", "ISCC.exe"));
accessSync(compiler);
execFileSync(
  process.platform === "win32" ? "pnpm.cmd" : "pnpm",
  ["desktop:windows"],
  {
    cwd: join(import.meta.dirname, "../.."),
    env: {
      ...process.env,
      EPSILON_DESKTOP_VERSION: version,
      EPSILON_WINDOWS_VERSION: windows,
    },
    shell: process.platform === "win32",
    stdio: "inherit",
  },
);
for (const file of [
  "Epsilon.exe",
  "resources/EpsilonVideo.exe",
  "resources/app.asar",
])
  accessSync(join("dist/Epsilon-win32-x64", file));
const script = join(import.meta.dirname, "installer.iss");
execFileSync(
  compiler,
  [
    "/Qp",
    "/DReleaseVersion=" + version,
    "/DNumericVersion=" + windows,
    wsl
      ? execFileSync("wslpath", ["-w", script], { encoding: "utf8" }).trim()
      : script,
  ],
  { stdio: "inherit" },
);
