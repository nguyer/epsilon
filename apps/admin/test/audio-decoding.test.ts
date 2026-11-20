import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { convertPcm } from "../src/audio/pcm";
import { decodePcm } from "../src/audio/pcm-decoder";
import { DecodedAudioCache } from "../src/audio/decoded-cache";
test("background PCM conversion preserves interleaved channels and sanitizes invalid floats", async () => {
  const data = new ArrayBuffer(24),
    view = new DataView(data);
  [0.25, -0.5, 0.75, 1, NaN, Infinity].forEach((value, i) =>
    view.setFloat32(i * 4, value, true),
  );
  const format = { channels: 2, bits: 32, format: 3, blockAlign: 8 };
  const converted = convertPcm(data, format);
  assert.deepEqual([...converted[0]], [0.25, 0.75, 0]);
  assert.deepEqual([...converted[1]], [-0.5, 1, 0]);
  const fallback = await decodePcm(data, format, new AbortController().signal);
  assert.deepEqual(fallback, converted);
  const abort = new AbortController();
  abort.abort();
  await assert.rejects(decodePcm(data, format, abort.signal));
});
test("decoded audio cache is bounded, refreshes recent entries and can be cleared", () => {
  const cache = new DecodedAudioCache(16);
  const buffer = (n: number) =>
    ({ length: n, numberOfChannels: 1 }) as AudioBuffer;
  const a = buffer(2),
    b = buffer(2),
    c = buffer(2);
  cache.put("a", a);
  cache.put("b", b);
  assert.equal(cache.get("a"), a);
  cache.put("c", c);
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.get("a"), a);
  assert.equal(cache.get("c"), c);
  cache.put("oversized", buffer(10));
  assert.equal(cache.get("oversized"), undefined);
  cache.clear();
  assert.equal(cache.get("a"), undefined);
});

test("worker decoding returns channel buffers and failures preserve a fallback path", async () => {
  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    static instance: FakeWorker;
    constructor() {
      FakeWorker.instance = this;
    }
    postMessage({
      id,
      data,
      info,
    }: {
      id: number;
      data: ArrayBuffer;
      info: Parameters<typeof convertPcm>[1];
    }) {
      queueMicrotask(() =>
        this.onmessage?.({ data: { id, channels: convertPcm(data, info) } }),
      );
    }
    terminate() {}
  }
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    value: FakeWorker,
  });
  const data = new Int16Array([-32768, 16384]).buffer;
  const info = { channels: 1, bits: 16, format: 1, blockAlign: 2 };
  try {
    assert.deepEqual(
      [...(await decodePcm(data, info, new AbortController().signal))[0]],
      [-1, 0.5],
    );
    mock.method(FakeWorker.instance, "postMessage", () =>
      queueMicrotask(() => FakeWorker.instance.onerror?.()),
    );
    assert.deepEqual(
      [...(await decodePcm(data, info, new AbortController().signal))[0]],
      [-1, 0.5],
    );
  } finally {
    mock.restoreAll();
    if (previous) Object.defineProperty(globalThis, "Worker", previous);
    else Reflect.deleteProperty(globalThis, "Worker");
  }
});
