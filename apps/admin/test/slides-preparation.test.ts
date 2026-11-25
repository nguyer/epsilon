import { test } from "node:test";
import assert from "node:assert/strict";
import { acquireVideo, releaseVideo } from "../src/slides/media-cache";
import {
  defaultStyle,
  slideResources,
  type DeckItem,
} from "@church/slides-model";
test("presentation manifests deduplicate media and omit private song data", () => {
  const asset = (id: string) => ({ id, kind: "video" as const });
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

test("recent backgrounds resume with the same buffered element and evict older players", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  class FakeVideo {
    src = "";
    currentTime = 14;
    readyState = 2;
    error = null;
    addEventListener() {}
    load() {}
    pause() {}
    removeAttribute() {
      this.src = "";
    }
  }
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { createElement: () => new FakeVideo() },
  });
  const media = ["a", "b", "c"].map((id) => ({ id, kind: "video" as const }));
  try {
    const first = acquireVideo(media[0], true);
    releaseVideo(media[0], first, true);
    const resumed = acquireVideo(media[0], true);
    assert.equal(resumed, first);
    assert.equal(resumed.currentTime, 14);
    releaseVideo(media[0], resumed, true);
    for (const item of media.slice(1))
      releaseVideo(item, acquireVideo(item, true), true);
    assert.equal(first.src, "");
    for (const item of media.slice(1))
      releaseVideo(item, acquireVideo(item, true));
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
