import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react(), pdfAssets()],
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
