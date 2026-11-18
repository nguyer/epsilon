import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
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
    await registerWeb(app, dir);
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
