// Standalone fallback only. Online launches still load the selected server's UI.
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const config = {
  absWorkingDir: root,
  bundle: true,
  write: false,
  minify: true,
  format: "esm",
  resolveExtensions: [".tsx", ".ts", ".jsx", ".js", ".json"],
  target: "safari17",
  jsx: "automatic",
  define: {
    "import.meta.env.DEV": "false",
    "process.env.NODE_ENV": '"production"',
  },
  loader: { ".ttf": "dataurl", ".woff2": "dataurl" },
};
const workers = new Map();
const { outputFiles } = await build({
  ...config,
  entryPoints: ["src/bootstrap.ts", "public/assets/fonts/inter/inter.css"],
  outdir: "out",
  plugins: [
    {
      name: "offline-assets",
      setup(b) {
        b.onResolve({ filter: /^\/assets\// }, ({ path }) => ({
          path: resolve(root, "public" + path),
        }));
        b.onResolve({ filter: /\?raw$/ }, async ({ path, resolveDir }) => {
          const result = await b.resolve(path.slice(0, -4), {
            resolveDir,
            kind: "import-statement",
          });
          return { path: result.path, namespace: "raw" };
        });
        b.onLoad({ filter: /.*/, namespace: "raw" }, async ({ path }) => ({
          contents: await readFile(path, "utf8"),
          loader: "text",
        }));
        // WebKit cannot fetch worker entry points from the server in airplane mode.
        b.onLoad({ filter: /\.ts$/ }, async ({ path }) => {
          if (!path.startsWith(resolve(root, "src") + sep)) return;
          let contents = await readFile(path, "utf8");
          const urls =
            /new URL\("([^"]+-worker\.(?:ts|js))", import\.meta\.url\)/g;
          if (!contents.includes("import.meta.url")) return;
          const declarations = new Map();
          for (const [expression, relative] of contents.matchAll(urls)) {
            const file = resolve(dirname(path), relative);
            if (!workers.has(file))
              workers.set(file, build({ ...config, entryPoints: [file] }));
            const result = await workers.get(file);
            if (!declarations.has(expression)) {
              declarations.set(
                expression,
                "const offlineWorker" +
                  declarations.size +
                  "=URL.createObjectURL(new Blob([" +
                  JSON.stringify(result.outputFiles[0].text) +
                  "],{type:'text/javascript'}));",
              );
              contents = contents.replaceAll(
                expression,
                "offlineWorker" + (declarations.size - 1),
              );
            }
          }
          return {
            contents: [...declarations.values(), contents].join("\n"),
            loader: "ts",
          };
        });
      },
    },
  ],
});
const js = outputFiles.find((f) => basename(f.path) === "bootstrap.js").text;
const css = outputFiles
  .filter((f) => f.path.endsWith(".css"))
  .map((f) => f.text)
  .join("\n");
const page = (await readFile(resolve(root, "index.html"), "utf8"))
  .replace(/<link\b[^>]*>/g, "")
  .replace("</head>", () => "<style>" + css + "</style></head>")
  .replace(
    '<script type="module" src="/src/bootstrap.ts"></script>',
    () =>
      '<script type="module">' +
      js.replace(/<\/script/gi, "<\\/script") +
      "</script>",
  );
if (!page.includes(js.slice(0, 100)) || !css || !workers.size)
  throw new Error("Incomplete native offline shell");
for (const target of [
  "../ios/Epsilon",
  "../desktop/assets",
  "../android/src/main/assets",
]) {
  const dir = resolve(root, target);
  await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, "offline.html"), page);
}
