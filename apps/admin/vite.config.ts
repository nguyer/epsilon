import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react(), pdfAssets(), offlineShell()],
  server: { proxy: { "/api": { target: "http://127.0.0.1:3001", ws: true } } },
});

// Keep fonts, CMaps and image decoders on this church's server in dev and builds.
function pdfAssets(): Plugin {
  const base = new URL("./node_modules/pdfjs-dist/", import.meta.url);
  return {
    name: "church-pdf-assets",
    async buildStart() {
      for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
        for (const file of await readdir(new URL(folder + "/", base), {
          withFileTypes: true,
        })) {
          if (file.isFile())
            this.emitFile({
              type: "asset",
              fileName: `assets/pdfjs/${folder}/${file.name}`,
              source: await readFile(new URL(`${folder}/${file.name}`, base)),
            });
        }
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match =
          /^\/assets\/pdfjs\/(cmaps|standard_fonts|wasm|iccs)\/([A-Za-z0-9_.-]+)$/.exec(
            (req.url ?? "").split("?")[0],
          );
        if (!match) return next();
        void readFile(fileURLToPath(new URL(`${match[1]}/${match[2]}`, base)))
          .then((data) => {
            res.setHeader(
              "Content-Type",
              match[2].endsWith(".wasm")
                ? "application/wasm"
                : match[2].endsWith(".js")
                  ? "text/javascript"
                  : "application/octet-stream",
            );
            res.end(data);
          })
          .catch(() => {
            res.statusCode = 404;
            res.end("PDF asset not found");
          });
      });
    },
  };
}

// Cache the complete built interface, including lazy Charts/PDF chunks and local fonts.
function offlineShell(): Plugin {
  return {
    name: "epsilon-offline-shell",
    enforce: "post",
    async generateBundle(_, bundle) {
      const publicRoot = new URL("./public/", import.meta.url);
      const publicFiles: string[] = [];
      async function walk(prefix = "") {
        for (const entry of await readdir(new URL(prefix, publicRoot), {
          withFileTypes: true,
        })) {
          const path = prefix + entry.name;
          if (entry.isDirectory()) await walk(path + "/");
          else publicFiles.push(path);
        }
      }
      await walk();
      const files = [...new Set([...Object.keys(bundle), ...publicFiles])]
        .filter((path) => !path.endsWith(".map"))
        .sort();
      if (!files.includes("index.html"))
        throw new Error("Offline shell is missing index.html");
      const [shell, store, video] = await Promise.all(
        [
          "offline/worker.js",
          "slides/asset-store.js",
          "offline/slide-video.js",
        ].map((path) =>
          readFile(new URL("./src/" + path, import.meta.url), "utf8"),
        ),
      );
      const messageKey =
        "Could not verify the offline app. Reconnect and reopen εpsilon.";
      const offlineText = Object.fromEntries(
        await Promise.all(
          ["en", "es"].map(async (locale) => {
            const catalog = JSON.parse(
              await readFile(
                new URL(
                  "../../packages/i18n/src/" + locale + ".json",
                  import.meta.url,
                ),
                "utf8",
              ),
            );
            return [locale, catalog[messageKey]];
          }),
        ),
      );
      const source = [shell, store.replace(/^export /gm, ""), video]
        .join("\n")
        .replace("__EPSILON_OFFLINE_TEXT__", JSON.stringify(offlineText));
      const hash = createHash("sha256").update(source);
      for (const name of files) {
        const entry = bundle[name];
        hash.update(name);
        hash.update(
          entry
            ? entry.type === "chunk"
              ? entry.code
              : entry.source
            : await readFile(new URL(name, publicRoot)),
        );
      }
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: source
          .replace(
            "__EPSILON_CACHE__",
            JSON.stringify("epsilon-shell-" + hash.digest("hex").slice(0, 20)),
          )
          .replace(
            "__EPSILON_FILES__",
            JSON.stringify(files.map((path) => "/" + path)),
          ),
      });
    },
  };
}
