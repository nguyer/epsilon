import { build } from "vite";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const result = await build({
  root,
  configFile: false,
  publicDir: false,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: resolve(root, "src/native/Switcher.tsx"),
      formats: ["iife"],
      name: "EpsilonSwitcher",
    },
  },
});
const files = (Array.isArray(result) ? result[0] : result).output;
const js = files.find((f) => f.type === "chunk").code;
const css = files.find((f) => f.fileName.endsWith(".css")).source;
const font = await readFile(
  resolve(root, "public/assets/fonts/inter/InterVariable.woff2"),
  "base64",
);
// The switcher runs in its own WebView and never fetches executable content.
const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; form-action 'none'; base-uri 'none'">
<title>Epsilon</title><style>@font-face{font-family:"Epsilon UI";src:url(data:font/woff2;base64,${font});font-weight:100 900;}${css}</style>
</head><body><div id="root"></div><script>${js.replace(/<\/script/gi, "<\\/script")}</script></body></html>`;
for (const dest of [
  "../android/src/main/assets",
  "../ios/Epsilon",
  "../desktop/assets",
]) {
  const dir = resolve(root, dest);
  await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, "switcher.html"), html);
  await writeFile(
    resolve(dir, "Inter-LICENSE.txt"),
    await readFile(resolve(root, "public/assets/fonts/inter/LICENSE.txt")),
  );
}
