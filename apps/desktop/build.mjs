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
for (const file of ["main.cjs", "preload.cjs", "picker.cjs", "storage.cjs"])
  await copyFile(file, join(dir, file));
await build({
  entryPoints: ["lan.cjs"],
  bundle: true,
  platform: "node",
  outfile: join(dir, "lan.cjs"),
});
const { version } = JSON.parse(await readFile("package.json", "utf8"));
await writeFile(
  join(dir, "package.json"),
  JSON.stringify({ name: "Epsilon", version, main: "main.cjs" }),
);
let icon;
if (platform === "win32") {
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
    electronVersion: "45.8.2",
    name: "Epsilon",
    appBundleId: "stream.opendev.epsilon.desktop",
    out: "dist",
    overwrite: true,
    asar: true,
    prune: false,
  }),
);
