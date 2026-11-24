import { test } from "node:test";
import assert from "node:assert/strict";
import {
  defaultStyle,
  slideResources,
  type DeckItem,
} from "@church/slides-model";
import { upcomingMedia } from "../src/slides/preparation";
import {
  prepareMedia,
  acquireVideo,
  releaseVideo,
  clearPreparedMedia,
} from "../src/slides/media-cache";
test("preparation follows current service order, deduplicates backgrounds and bounds lookahead", () => {
  const asset = (id: string) => ({ id, kind: "video" as const });
  const resources = [
    { id: "past", style: defaultStyle, media: [asset("past")] },
    { id: "current", style: defaultStyle, media: [asset("a"), asset("a")] },
    { id: "next", style: defaultStyle, media: [asset("a"), asset("b")] },
    { id: "later", style: defaultStyle, media: [asset("c"), asset("d")] },
  ];
  assert.deepEqual(
    upcomingMedia(resources, "current").map((m) => m.id),
    ["a", "b", "c"],
  );
  assert.deepEqual(upcomingMedia([], null), []);
  assert.deepEqual(
    upcomingMedia(resources, "next", "b").map((m) => m.id),
    ["b", "c", "d"],
  );
  const manifest = slideResources([
    {
      id: "current",
      title: "Private",
      lines: [{ text: "Lyrics" }],
      style: { ...defaultStyle, backgroundMedia: asset("a") },
      slides: [{ media: asset("a") }, { media: asset("b") }],
    } as unknown as DeckItem,
  ]);
  assert.deepEqual(manifest[0].media, [asset("a"), asset("b")]);
  assert.equal("lines" in manifest[0], false);
  assert.equal("title" in manifest[0], false);
});
test("buffered video is reused, never shared by visible canvases, and released on eviction", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  const made: any[] = [];
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: () => {
        const video = {
          src: "",
          paused: false,
          loads: 0,
          currentTime: 7,
          pause() {
            this.paused = true;
          },
          load() {
            this.loads++;
          },
          removeAttribute() {
            this.src = "";
          },
          addEventListener() {},
        };
        made.push(video);
        return video;
      },
    },
  });
  const a = { id: "a", kind: "video" as const },
    b = { ...a, id: "b" };
  try {
    prepareMedia([a, b]);
    assert.equal(made.length, 2);
    const first = acquireVideo(a);
    assert.equal(first, made[0]);
    prepareMedia([a, b]);
    assert.equal(
      made.length,
      2,
      "do not buffer a duplicate of a visible video",
    );
    const second = acquireVideo(a);
    assert.notEqual(
      first,
      second,
      "two previews cannot steal each other's element",
    );
    releaseVideo(a, first);
    releaseVideo(a, second);
    assert.equal(acquireVideo(a), first);
    releaseVideo(a, first);
    prepareMedia([b]);
    assert.equal(first.src, "", "evicted video releases its decoder/download");
    clearPreparedMedia();
    assert.equal(made[1].src, "");
    prepareMedia([a]);
    const failed = made.at(-1);
    failed.error = { code: 2 };
    const retry = acquireVideo(a);
    assert.notEqual(
      retry,
      failed,
      "an idle network failure must not poison the next playback",
    );
    releaseVideo(a, retry);
  } finally {
    clearPreparedMedia();
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
