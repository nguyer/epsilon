import { test } from "node:test";
import assert from "node:assert/strict";
import { createPosterCache } from "../src/slides/media-cache";
const video = (id: string) => ({ id, kind: "video" as const });
test("thumbnail posters share one decode per file and limit concurrent decoders", async () => {
  const releases = new Map<string, (url: string) => void>(),
    started: string[] = [];
  const cache = createPosterCache(
    (media) =>
      new Promise((resolve) => {
        started.push(media.id);
        releases.set(media.id, resolve);
      }),
  );
  const a = cache.get(video("a")),
    again = cache.get(video("a")),
    b = cache.get(video("b")),
    c = cache.get(video("c"));
  assert.equal(a, again);
  await Promise.resolve();
  assert.deepEqual(started, ["a", "b"]);
  releases.get("a")!("frame-a");
  assert.equal(await a, "frame-a");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, ["a", "b", "c"]);
  releases.get("b")!("frame-b");
  releases.get("c")!("frame-c");
  await Promise.all([b, c]);
  assert.equal(await cache.get(video("a")), "frame-a");
  assert.equal(started.filter((id) => id === "a").length, 1);
});
test("a failed poster can retry after a connection failure", async () => {
  let attempts = 0;
  const cache = createPosterCache(async () => {
    if (++attempts === 1) throw new Error("Offline");
    return "recovered-frame";
  });
  await assert.rejects(cache.get(video("a")));
  assert.equal(await cache.get(video("a")), "recovered-frame");
  assert.equal(attempts, 2);
});

test("background changes retain the previous scene until ready and ignore stale loads/cleanup", async () => {
  const { requestBackground, revealBackground, finishBackground } =
    await import("../src/slides/background-state");
  const a = { key: "a", color: "#000000", visible: true },
    b = { key: "b", color: "#000000", visible: false },
    c = { key: "c", color: "#000000", visible: false };
  let layers = requestBackground([a], b, true);
  assert.deepEqual(layers, [a, b]);
  assert.equal(revealBackground(layers, "a", "b"), layers);
  layers = requestBackground(layers, c, true);
  assert.deepEqual(layers, [a, c]);
  assert.equal(finishBackground(layers, "b"), layers);
  layers = revealBackground(layers, "c", "c");
  assert.equal(layers[1].visible, true);
  assert.deepEqual(finishBackground(layers, "c"), [layers[1]]);
  assert.deepEqual(requestBackground(layers, a, false), [a]);
});
