import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mediaThumbnailUrl, mediaUrl } from "@church/slides-model";
import {
  warmMediaPreviews,
  mediaPreview,
  offlinePickerAssets,
} from "../src/offline/media-previews";
import { cachedAsset, putAsset } from "../src/slides/assets";
import { selectMedia } from "../src/media-selection";
const image = {
  id: "a",
  kind: "image" as const,
  mime: "image/png",
  folderId: "nested",
};
const video = { id: "b", kind: "video" as const, mime: "video/mp4" };
const pdf = { id: "c", kind: "pdf" as const };
const audio = { id: "d", kind: "audio" as const };
test("media previews download only stills across folders and survive an offline reopen", async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(url);
    return new Response("still", { headers: { "Content-Type": "image/jpeg" } });
  });
  await Promise.all([
    warmMediaPreviews([image, video, pdf, audio]),
    mediaPreview(image, false),
  ]);
  await warmMediaPreviews([image, video]);
  assert.deepEqual(requests.sort(), [
    mediaThumbnailUrl(image),
    mediaThumbnailUrl(video),
  ]);
  for (const asset of [image, video]) {
    assert.equal(await cachedAsset(mediaUrl(asset)), undefined);
    assert.equal(await (await mediaPreview(asset, true))?.text(), "still");
  }
  assert.equal(requests.length, 2);
});
test("video posters allow selection by ID, including in slide ranges", () => {
  const saved = new Set([
    mediaUrl(image),
    mediaThumbnailUrl(video),
    mediaUrl(pdf),
  ]);
  assert.deepEqual(
    offlinePickerAssets(
      [video],
      new Set(),
      (url) => url === mediaThumbnailUrl(video),
    ),
    [video],
  );
  assert.deepEqual(
    offlinePickerAssets([image], new Set([mediaThumbnailUrl(image)])),
    [{ ...image, previewOnly: true }],
  );
  const list = offlinePickerAssets([image, video, pdf, audio], saved);
  const ids = list.filter((a) => !a.previewOnly).map((a) => a.id);
  assert.deepEqual(list, [image, video, pdf]);
  assert.deepEqual(
    [...selectMedia(ids, new Set(["a"]), "c", "a", true, true)],
    ["a", "b", "c"],
  );
  assert.deepEqual(
    offlinePickerAssets([video], saved, (url) => url === mediaUrl(video)),
    [video],
  );
});
test("offline uploads and legacy full images can be previewed without a thumbnail request", async (t) => {
  const upload = { ...image, id: "upload" };
  await putAsset(
    mediaUrl(upload),
    new Blob(["original"], { type: "image/png" }),
    undefined,
    true,
  );
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 404 }),
  );
  assert.equal(await (await mediaPreview(upload, true))?.text(), "original");
  assert.equal(fetch.mock.callCount(), 0);
});
