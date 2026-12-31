import { build } from "esbuild";
import { packager } from "@electron/packager";
import { cp, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [platform = process.platform, arch = process.arch] =
  process.argv.slice(2);
const dir = join(import.meta.dirname, "dist", "app");
await mkdir(dir, { recursive: true });
await cp("assets", join(dir, "assets"), { recursive: true });
await copyFile("../admin/public/icons/icon-512.png", join(dir, "icon.png"));
for (const file of [
  "main.cjs",
  "window.cjs",
  "preload.cjs",
  "picker.cjs",
  "storage.cjs",
  "video.cjs",
  "video-timing.cjs",
])
  await copyFile(file, join(dir, file));
await build({
  entryPoints: ["lan.cjs"],
  bundle: true,
  platform: "node",
  outfile: join(dir, "lan.cjs"),
});
const version =
  process.env.EPSILON_DESKTOP_VERSION ??
  JSON.parse(await readFile("package.json", "utf8")).version;
await writeFile(
  join(dir, "package.json"),
  JSON.stringify({
    name: "Epsilon",
    author: "Epsilon contributors",
    version,
    main: "main.cjs",
  }),
);
let icon;
let helper;
if (platform === "win32") {
  helper = join(import.meta.dirname, "dist", "EpsilonVideo.exe");
  if (process.env.EPSILON_VIDEO_EXE)
    await copyFile(process.env.EPSILON_VIDEO_EXE, helper);
  else {
    const { execFileSync } = await import("node:child_process");
    const { mkdtemp, unlink, rmdir } = await import("node:fs/promises");
    const wsl = process.platform !== "win32";
    const read = (exe, args) =>
      execFileSync(exe, args, { encoding: "utf8" }).trim();
    const temp = wsl
      ? read("wslpath", ["-u", read("cmd.exe", ["/d", "/c", "echo %TEMP%"])])
      : process.env.TEMP;
    const work = await mkdtemp(join(temp, "epsilon-video-"));
    try {
      await copyFile("video.cpp", join(work, "video.cpp"));
      await copyFile("build-video.cmd", join(work, "build-video.cmd"));
      execFileSync("cmd.exe", ["/d", "/c", "build-video.cmd"], {
        cwd: work,
        stdio: "inherit",
        windowsVerbatimArguments: true,
      });
      await copyFile(join(work, "EpsilonVideo.exe"), helper);
    } finally {
      for (const file of [
        "build-video.cmd",
        "video.cpp",
        "video.obj",
        "EpsilonVideo.exe",
      ])
        await unlink(join(work, file)).catch(() => {});
      await rmdir(work).catch(() => {});
    }
  }
  const png = await readFile("../admin/public/icons/icon-192.png");
  // One PNG-backed 32-bit Windows icon.
  const header = Buffer.from([
    0, 0, 1, 0, 1, 0, 192, 192, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 22, 0, 0, 0,
  ]);
  header.writeUInt32LE(png.length, 14);
  icon = join(import.meta.dirname, "dist", "Epsilon.ico");
  await writeFile(icon, Buffer.concat([header, png]));
}
console.log(
  await packager({
    dir,
    platform,
    arch,
    icon,
    extraResource: helper ? [helper] : [],
    electronVersion: "45.8.2",
    name: "Epsilon",
    appVersion: version,
    buildVersion: process.env.EPSILON_WINDOWS_VERSION,
    appBundleId: "stream.opendev.epsilon.desktop",
    out: "dist",
    overwrite: true,
    asar: true,
    prune: false,
  }),
);
