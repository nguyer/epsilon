import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { registerWeb } from "../src/web.js";
test("bookmarked app pages serve the frontend while missing APIs and files remain 404", async () => {
  const dir = await mkdtemp(join(tmpdir(), "church-routes-"));
  const app = Fastify();
  try {
    await writeFile(
      join(dir, "index.html"),
      "<!doctype html><title>Church app</title>",
    );
    await writeFile(
      join(dir, "sw.js"),
      "self.addEventListener('fetch', () => {});",
    );
    await registerWeb(app, dir);
    const worker = await app.inject("/sw.js");
    assert.equal(worker.statusCode, 200);
    assert.match(worker.headers["content-type"]!, /javascript/);
    assert.equal(worker.headers["cache-control"], "no-cache");
    for (const path of [
      "/songs",
      "/songs/00000000-0000-4000-8000-000000000001",
      "/planning/services/00000000-0000-4000-8000-000000000001",
      "/music-stand/services/00000000-0000-4000-8000-000000000001?page=2",
      "/slides/services/00000000-0000-4000-8000-000000000001",
      "/slides/settings",
      "/slides/services/00000000-0000-4000-8000-000000000001/settings",
      "/slides/services/00000000-0000-4000-8000-000000000001/audience",
      "/slides/services/00000000-0000-4000-8000-000000000001/confidence",
      "/admin",
      "/people",
      "/media",
      "/settings",
      "/account",
      "/charts/settings",
      "/charts/songs/00000000-0000-4000-8000-000000000001?document=chart",
      "/plans/services/00000000-0000-4000-8000-000000000001",
      "/charts/services/00000000-0000-4000-8000-000000000001?page=2",
    ]) {
      const res = await app.inject(path);
      assert.equal(res.statusCode, 200, path);
      assert.match(res.headers["content-type"]!, /text\/html/);
      assert.match(res.body, /Church app/);
    }
    for (const path of [
      "/api/missing",
      "/api/resources/missing",
      "/assets/missing.js",
      "/private",
      "/songs/not-an-id",
    ]) {
      assert.equal((await app.inject(path)).statusCode, 404, path);
    }
    assert.equal(
      (await app.inject({ method: "POST", url: "/slides" })).statusCode,
      404,
    );
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("PWA manifest and install icons are publicly served with valid metadata and image sizes", async () => {
  const root = fileURLToPath(new URL("../../admin/public/", import.meta.url));
  const app = Fastify();
  try {
    await registerWeb(app, root);
    const response = await app.inject("/manifest.webmanifest");
    assert.equal(response.statusCode, 200);
    assert.match(
      response.headers["content-type"]!,
      /application\/manifest\+json/,
    );
    const manifest = response.json();
    assert.equal(manifest.name, "εpsilon");
    assert.equal(manifest.id, "/");
    assert.equal(manifest.scope, "/");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.prefer_related_applications, false);
    for (const size of [192, 512])
      assert.ok(
        manifest.icons.some(
          (icon: { sizes: string; purpose: string }) =>
            icon.sizes === `${size}x${size}` && icon.purpose === "any",
        ),
      );
    assert.ok(
      manifest.icons.some(
        (icon: { purpose: string }) => icon.purpose === "maskable",
      ),
    );
    for (const icon of manifest.icons) {
      const res = await app.inject(icon.src);
      assert.equal(res.statusCode, 200);
      assert.match(res.headers["content-type"]!, /image\/png/);
      assert.deepEqual(
        [...res.rawPayload.subarray(0, 8)],
        [137, 80, 78, 71, 13, 10, 26, 10],
      );
      const [width, height] = icon.sizes.split("x").map(Number);
      assert.equal(res.rawPayload.readUInt32BE(16), width);
      assert.equal(res.rawPayload.readUInt32BE(20), height);
    }
    const apple = await app.inject("/icons/apple-touch-icon.png");
    assert.equal(apple.statusCode, 200);
    assert.equal(apple.rawPayload.readUInt32BE(16), 180);
    const svg = await app.inject("/icons/epsilon.svg");
    assert.equal(svg.statusCode, 200);
    assert.match(svg.headers["content-type"]!, /image\/svg\+xml/);
    assert.equal((await app.inject("/icons/missing.png")).statusCode, 404);
    const html = await readFile(
      new URL("../../admin/index.html", import.meta.url),
      "utf8",
    );
    assert.match(html, /rel="manifest" href="\/manifest.webmanifest"/);
    assert.match(html, /rel="apple-touch-icon"/);
  } finally {
    await app.close();
  }
});
