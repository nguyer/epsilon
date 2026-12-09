import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { instrumentOperations } from "../src/operations.js";
import { createShutdown } from "../src/shutdown.js";
import { createVideoThumbnails } from "../src/modules/video-thumbnails.js";
import { buildApp } from "../src/app.js";
import type { Database } from "@church/database";
test("draining makes readiness unavailable without affecting liveness or exposing metrics", async () => {
  process.env.NODE_ENV = "test";
  const directory = await mkdtemp(join(tmpdir(), "operations-"));
  const app = await buildApp(
    { execute: async () => [] } as unknown as Database,
    directory,
  );
  try {
    assert.equal((await app.inject("/api/ready")).statusCode, 200);
    assert.equal((await app.inject("/api/operations")).statusCode, 401);
    app.beginDrain();
    assert.equal((await app.inject("/api/ready")).statusCode, 503);
    assert.equal((await app.inject("/api/health")).statusCode, 200);
    assert.equal((await app.inject("/api/runtime")).statusCode, 503);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
});
test("operational counters track completed requests and failures without probe traffic", async () => {
  const app = Fastify();
  const operations = instrumentOperations(app);
  app.get("/ok", async () => ({ ok: true }));
  app.get("/bad", async (_req, reply) => reply.code(503).send());
  app.get("/api/health", async () => ({ status: "ok" }));
  try {
    await app.inject("/ok");
    await app.inject("/bad");
    await app.inject("/api/health");
    const stats = operations.snapshot();
    assert.equal(stats.requests.completed, 2);
    assert.equal(stats.requests.failed, 1);
    assert.equal(stats.requests.active, 0);
    assert.ok(stats.memory.rss > 0);
  } finally {
    await app.close();
  }
});
test("shutdown is idempotent and drains before close, with a bounded deadline", async () => {
  const events: string[] = [];
  let forced = false;
  const close = createShutdown(
    {
      beginDrain: () => {
        events.push("drain");
      },
      close: async () => {
        events.push("close");
      },
    },
    { delayMs: 5, timeoutMs: 100 },
    () => {
      forced = true;
    },
  );
  await Promise.all([close(), close()]);
  assert.deepEqual(events, ["drain", "close"]);
  assert.equal(forced, false);
  let finish: () => void = () => {};
  const stuck = createShutdown(
    {
      beginDrain() {},
      close: () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    },
    { delayMs: 0, timeoutMs: 5 },
    () => {
      forced = true;
    },
  );
  const pending = stuck();
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(forced, true);
  finish();
  await pending;
});
test("thumbnail shutdown cancels active materialization and queued jobs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "thumbnail-stop-"));
  let active = 0;
  const thumbnails = createVideoThumbnails(
    directory,
    undefined,
    async (_video, signal) => {
      active++;
      await new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true,
        });
      });
      throw new Error("unreachable");
    },
  );
  const pending = Array.from({ length: 4 }, () =>
    thumbnails.get({ id: randomUUID(), mime: "video/mp4" }),
  );
  const results = Promise.allSettled(pending);
  try {
    const deadline = Date.now() + 2000;
    while (active < 2 && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(active, 2);
    await thumbnails.close();
    assert.ok((await results).every((result) => result.status === "rejected"));
    await assert.rejects(
      thumbnails.get({ id: randomUUID(), mime: "video/mp4" }),
      /stopping/,
    );
  } finally {
    await thumbnails.close();
    await rm(directory, { recursive: true, force: true });
  }
});
