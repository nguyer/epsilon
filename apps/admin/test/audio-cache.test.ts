import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { DeviceAudioStore, type AudioStore } from "../src/audio/device-store";
import { AudioRangeCache, audioBlockCount } from "../src/audio/range-cache";
import type { Resource } from "@church/music-model";
const resource = { id: "stem", name: "Stem.wav", bytes: 1500000 } as Resource;
const bytes = (start: number, end: number) =>
  Uint8Array.from({ length: end - start + 1 }, (_, i) => (start + i) % 251)
    .buffer;
test("saved byte blocks survive a new reader, reassemble exact ranges and are partitioned by user", async () => {
  const store = new DeviceAudioStore(new IDBFactory(), "cache-test"),
    calls: { start: number; end: number }[] = [];
  const cache = new AudioRangeCache(store, async (_, start, end) => {
    calls.push({ start, end });
    return bytes(start, end);
  });
  cache.setUser("alice");
  const signal = new AbortController().signal;
  await cache.save([resource], signal, () => {});
  assert.deepEqual(calls, [{ start: 0, end: resource.bytes - 1 }]);
  const status = await cache.status();
  assert.equal(status.bytes, resource.bytes);
  assert.equal(status.files[0].savedBlocks, audioBlockCount(resource.bytes));
  const reopened = new AudioRangeCache(store, async () => {
    throw new Error("Network is offline");
  });
  reopened.setUser("alice");
  const range = new Uint8Array(
    await reopened.range(resource, 65000, 70000, signal),
  );
  assert.deepEqual(range, new Uint8Array(bytes(65000, 70000)));
  await reopened.save([resource], signal, () => {});
  reopened.setUser("bob");
  await assert.rejects(reopened.range(resource, 0, 11, signal), /offline/);
  assert.equal((await reopened.status()).bytes, 0);
  reopened.setUser("alice");
  await reopened.clear();
  assert.equal((await reopened.status()).bytes, 0);
  await assert.rejects(reopened.range(resource, 0, 11, signal), /offline/);
});
test("one cancelled cache reader does not cancel another reader of the same download", async () => {
  const store = new DeviceAudioStore(new IDBFactory(), "shared-test");
  let release!: (data: ArrayBuffer) => void,
    calls = 0,
    networkSignal: AbortSignal | undefined;
  const cache = new AudioRangeCache(store, async (_, start, end, signal) => {
    calls++;
    networkSignal = signal;
    return new Promise((resolve) => {
      release = () => resolve(bytes(start, end));
    });
  });
  cache.setUser("user");
  const a = new AbortController(),
    b = new AbortController();
  const first = cache.range(resource, 0, 11, a.signal),
    second = cache.range(resource, 0, 11, b.signal);
  const rejected = assert.rejects(first, { name: "AbortError" });
  while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
  a.abort();
  await rejected;
  assert.equal(networkSignal!.aborted, false);
  release(new ArrayBuffer(0));
  assert.deepEqual(new Uint8Array(await second), new Uint8Array(bytes(0, 11)));
  assert.equal(calls, 1);
});
test("unavailable or full device storage does not break streaming and cannot report a successful save", async () => {
  const store: AudioStore = {
    get: async () => null,
    put: async () => false,
    putBatch: async () => false,
    blockKeys: async () => new Set(),
    files: async () => [],
    markDownloaded: async () => false,
    clear: async () => {},
  };
  const cache = new AudioRangeCache(store, async (_, start, end) =>
    bytes(start, end),
  );
  cache.setUser("user");
  assert.equal(
    (await cache.range(resource, 0, 11, new AbortController().signal))
      .byteLength,
    12,
  );
  assert.match(cache.storageWarning, /full or unavailable/);
  await assert.rejects(
    cache.save([resource], new AbortController().signal, () => {}),
    /full or unavailable/,
  );
});
test("new resource versions never reuse old cached bytes and playback aborts queued reads", async () => {
  const store = new DeviceAudioStore(new IDBFactory(), "version-test");
  let calls = 0;
  const cache = new AudioRangeCache(store, async (_, start, end) => {
    calls++;
    return bytes(start, end);
  });
  cache.setUser("user");
  const signal = new AbortController().signal;
  await cache.range(resource, 0, 11, signal);
  await cache.range({ ...resource, bytes: resource.bytes + 1 }, 0, 11, signal);
  assert.equal(calls, 2);
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(cache.range(resource, 0, 11, aborted.signal), {
    name: "AbortError",
  });
});

test("clearing service audio removes only its resources and preserves other users and services", async () => {
  const store = new DeviceAudioStore(new IDBFactory(), "service-clear-test");
  const cache = new AudioRangeCache(store, async (_, start, end) =>
    bytes(start, end),
  );
  const first = { ...resource, id: "service-a", bytes: 200 },
    second = { ...resource, id: "service-b", bytes: 300 };
  const signal = new AbortController().signal;
  cache.setUser("alice");
  await cache.save([first, second], signal, () => {});
  cache.setUser("bob");
  await cache.save([first], signal, () => {});
  cache.setUser("alice");
  await cache.clear([first]);
  assert.deepEqual(
    (await cache.status()).files.map((f) => f.id),
    [second.id],
  );
  const offline = new AudioRangeCache(store, async () => {
    throw new Error("Offline");
  });
  offline.setUser("alice");
  assert.equal((await offline.range(second, 0, 10, signal)).byteLength, 11);
  await assert.rejects(offline.range(first, 0, 10, signal), /Offline/);
  offline.setUser("bob");
  assert.equal((await offline.range(first, 0, 10, signal)).byteLength, 11);
  const { serviceAudioSaved } = await import("../src/musician/offline-status");
  assert.equal(
    serviceAudioSaved([first], (await offline.status()).files),
    true,
  );
  assert.equal(
    serviceAudioSaved([second], (await offline.status()).files),
    false,
  );
  assert.equal(serviceAudioSaved([], (await offline.status()).files), false);
});

test("explicit downloads mark cached files and offline pad reads never use the network", async () => {
  const store = new DeviceAudioStore(new IDBFactory());
  let requests = 0;
  const cache = new AudioRangeCache(store, async (_, start, end) => {
    requests++;
    return bytes(start, end);
  });
  cache.setUser("pad-player");
  const signal = new AbortController().signal;
  const part = { ...resource, bytes: 10 };
  const { trackDownloaded } = await import("../src/musician/offline-status");
  await cache.range(part, 0, 9, signal);
  assert.equal(trackDownloaded([part], (await cache.status()).files), false);
  await cache.save([part], signal, () => {});
  assert.equal(trackDownloaded([part], (await cache.status()).files), true);
  assert.equal(requests, 1);
  const offline = new AudioRangeCache(store, async () => {
    requests++;
    throw new Error("Unexpected network call");
  });
  offline.setUser("pad-player");
  assert.deepEqual(
    await offline.range(part, 0, 9, signal, "playback", true),
    bytes(0, 9),
  );
  await assert.rejects(
    offline.range({ ...part, id: "missing" }, 0, 9, signal, "playback", true),
    /not saved/,
  );
  assert.equal(requests, 1);
});

test("large offline downloads batch only missing blocks and keep the playback cache layout", async () => {
  const track = { ...resource, bytes: 12 * 1024 * 1024 };
  const store = new DeviceAudioStore(new IDBFactory(), "batched-download");
  const calls: { start: number; end: number }[] = [];
  const cache = new AudioRangeCache(store, async (_, start, end) => {
    calls.push({ start, end });
    return bytes(start, end);
  });
  const signal = new AbortController().signal;
  cache.setUser("singer");
  await cache.range(track, 0, 10, signal);
  const history: number[] = [];
  await cache.save([track], signal, (done) => history.push(done));
  const headerSize = 64 * 1024;
  const firstBatch = 8 * 1024 * 1024;
  assert.deepEqual(calls, [
    { start: 0, end: headerSize - 1 },
    { start: headerSize, end: headerSize + firstBatch - 1 },
    { start: headerSize + firstBatch, end: track.bytes - 1 },
  ]);
  assert.equal(history.at(-1), track.bytes);
  assert.equal(
    (await cache.status()).files[0].savedBlocks,
    audioBlockCount(track.bytes),
  );
  assert.deepEqual(
    await cache.range(
      track,
      headerSize - 5,
      headerSize + 5,
      signal,
      "playback",
      true,
    ),
    bytes(headerSize - 5, headerSize + 5),
  );
  assert.equal(calls.length, 3);
});

test(
  "offline download fetches the next range before the previous cache write completes",
  { timeout: 5000 },
  async () => {
    const track = { ...resource, bytes: 10 * 1024 * 1024 };
    let releaseWrite!: () => void;
    const holdFirstWrite = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let startFirstWrite!: () => void;
    const firstWriteStarted = new Promise<void>((resolve) => {
      startFirstWrite = resolve;
    });
    let startSecondFetch!: () => void;
    const secondFetchStarted = new Promise<void>((resolve) => {
      startSecondFetch = resolve;
    });
    let writes = 0;
    const store = new DeviceAudioStore(new IDBFactory(), "overlapped-download");
    const persist = store.putBatch.bind(store);
    store.putBatch = async (...args) => {
      if (++writes === 1) {
        startFirstWrite();
        await holdFirstWrite;
      }
      return persist(...args);
    };
    let requests = 0;
    const cache = new AudioRangeCache(store, async (_, start, end) => {
      if (++requests === 2) startSecondFetch();
      return new ArrayBuffer(end - start + 1);
    });
    cache.setUser("singer");
    const download = cache.save(
      [track],
      new AbortController().signal,
      () => {},
    );
    try {
      await firstWriteStarted;
      await secondFetchStarted;
      assert.equal(writes, 1);
    } finally {
      releaseWrite();
    }
    await download;
    assert.equal((await cache.status()).bytes, track.bytes);
  },
);

test(
  "two offline transfers can start together while playback can still fetch a block",
  { timeout: 5000 },
  async () => {
    const track = { ...resource, bytes: 18 * 1024 * 1024 };
    const playing = { ...resource, id: "playing-track", bytes: 64 };
    const store = new DeviceAudioStore(new IDBFactory(), "parallel-download");
    let release!: () => void;
    const holdDownloads = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ready!: () => void;
    const twoTransfersStarted = new Promise<void>((resolve) => {
      ready = resolve;
    });
    let active = 0;
    let maximum = 0;
    const cache = new AudioRangeCache(
      store,
      async (_resource, start, end, _signal, priority) => {
        if (priority === "download") {
          maximum = Math.max(maximum, ++active);
          if (active === 2) ready();
          await holdDownloads;
          active--;
        }
        return new ArrayBuffer(end - start + 1);
      },
    );
    cache.setUser("singer");
    const signal = new AbortController().signal;
    const download = cache.save([track], signal, () => {});
    try {
      await twoTransfersStarted;
      await cache.range(playing, 0, 10, signal);
      assert.equal(active, 2);
    } finally {
      release();
    }
    await download;
    assert.equal(maximum, 2);
    assert.equal(
      (await cache.status()).files.find(({ id }) => id === track.id)
        ?.savedBytes,
      track.bytes,
    );
  },
);

test("current track progress includes enabled pads without counting them twice or completing the whole service", async () => {
  const { audioDownloadStatus } =
    await import("../src/musician/offline-status");
  const song = { ...resource, bytes: 30 },
    pad = { ...resource, id: "pad", bytes: 10 },
    next = { ...resource, id: "next", bytes: 40 };
  const job = [song, pad];
  const all = [song, next, pad, pad];
  assert.equal(audioDownloadStatus(job, [], job, 0.5).progress, 0.5);
  assert.equal(audioDownloadStatus(all, [], job, 0.5).progress, 0.25);
  const cache = new AudioRangeCache(
    new DeviceAudioStore(new IDBFactory()),
    async (_, start, end) => bytes(start, end),
  );
  cache.setUser("test");
  const signal = new AbortController().signal;
  await cache.save([song], signal, () => {});
  assert.equal(
    audioDownloadStatus(job, (await cache.status()).files, [], null).ready,
    false,
  );
  await cache.save([pad], signal, () => {});
  const { files } = await cache.status();
  assert.deepEqual(audioDownloadStatus(job, files, [], null), {
    progress: 1,
    ready: true,
  });
  assert.deepEqual(audioDownloadStatus(all, files, [], null), {
    progress: 0.5,
    ready: false,
  });
});
