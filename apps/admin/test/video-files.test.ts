import { test } from "node:test";
import assert from "node:assert/strict";
import { streamVideo, videoKey, openVideo } from "../src/platform/video-files";

test("a video is published only after every byte reaches disk and incomplete writes are removed", async (t) => {
  const files = new Map<string, Blob>();
  const handles = {
    async getFileHandle(key: string) {
      return {
        async createWritable() {
          const parts: Blob[] = [];
          return new WritableStream<Uint8Array<ArrayBuffer>>({
            write(chunk) {
              parts.push(new Blob([chunk]));
            },
            close() {
              files.set(key, new Blob(parts));
            },
          });
        },
        async getFile() {
          return files.get(key)!;
        },
      };
    },
    async removeEntry(key: string) {
      files.delete(key);
    },
  };
  const previous = Object.getOwnPropertyDescriptor(navigator, "storage");
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: {
      getDirectory: async () => ({ getDirectoryHandle: async () => handles }),
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(navigator, "storage", previous);
    else Reflect.deleteProperty(navigator, "storage");
  });
  const data = () =>
    new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(c) {
        for (let i = 0; i < 4; i++) c.enqueue(new Uint8Array([i, i + 1]));
        c.close();
      },
    });
  const signal = new AbortController().signal;
  await assert.rejects(
    streamVideo(data(), "video/quicktime", 9, signal),
    /Incomplete/,
  );
  assert.equal(files.size, 0);
  const b = await streamVideo(data(), "video/quicktime", 8, signal);
  const key = videoKey(b)!;
  const cached = await openVideo(key, b.type);
  assert.equal(cached.type, "video/quicktime");
  assert.deepEqual(
    [...new Uint8Array(await cached.slice(3, 7).arrayBuffer())],
    [2, 2, 3, 3],
  );
  const { ownPeerVideo, peerVideoKey, parkPeerVideo, reusePeerVideo } =
    await import("../src/slides/peer-videos");
  const { learned, fingerprint } =
    await import("../src/slides/resource-fingerprint");
  const scope = peerVideoKey("account", "host", "video");
  learned(b, "a".repeat(44));
  ownPeerVideo(scope, b);
  parkPeerVideo(b);
  for (const wrong of [
    peerVideoKey("other", "host", "video"),
    peerVideoKey("account", "different", "video"),
  ])
    assert.equal(
      await reusePeerVideo(wrong, async () => assert.fail("wrong scope")),
      undefined,
    );
  assert.equal(await reusePeerVideo(scope, async () => undefined), undefined);
  const reused = await reusePeerVideo(scope, async (candidate) => {
    const lease = candidate.slice(0, candidate.size, candidate.type);
    learned(lease, fingerprint(candidate)!);
    return lease;
  });
  assert.equal(reused, b);
  assert.equal(
    await reusePeerVideo(scope, async () => assert.fail("already in use")),
    undefined,
  );
  // Simulate closing the peer session after the native index takes ownership.
  const { useStoragePort } = await import("../src/platform/files");
  const { storeVerifiedAsset, cachedAsset, clearPresentationMedia } =
    await import("../src/slides/assets");
  const { port1, port2 } = new MessageChannel();
  t.after(() => {
    port1.close();
    port2.close();
  });
  let index = "";
  port1.onmessage = ({ data: { id, command } }) => {
    assert.ok(
      command.action === "list" || command.key === "index",
      "only the index crosses the bridge",
    );
    if (command.action === "write") index = command.data;
    const value =
      command.action === "list"
        ? []
        : command.action === "read"
          ? index
            ? { data: index, size: Buffer.from(index, "base64").length }
            : null
          : true;
    port1.postMessage({ id, value });
  };
  useStoragePort(port2);
  const url = "/api/media/assets/movie/content";
  assert.equal(await storeVerifiedAsset(url, b, 123), true);
  assert.equal(videoKey(b), undefined);
  const { releaseVideoFile } = await import("../src/platform/video-files");
  releaseVideoFile(b);
  const reopened = await cachedAsset(url);
  assert.deepEqual(await reopened?.arrayBuffer(), await b.arrayBuffer());
  assert.equal(fingerprint(reopened), "a".repeat(44));
  await clearPresentationMedia(new Set(), new Set([url]));
  assert.equal(files.size, 0);
});
