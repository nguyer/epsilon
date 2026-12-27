import { queueSummary } from "../src/offline/diagnostics";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { DeviceAudioStore } from "../src/audio/device-store";
import { AudioRangeCache } from "../src/audio/range-cache";
import type { Resource } from "@church/music-model";
import {
  cachedPlan,
  pendingPlans,
  rememberPlan,
  editPlan,
  syncPlans,
} from "../src/offline/plans";
import type { Review } from "../src/offline/merge";
import type { ServiceDetail } from "@church/planning-model";

test("force-close during save, cold start offline, then reconcile the lost acknowledgement without repeating the write", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "epsilon-recovery-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const phase of ["save", "offline", "reconnect"]) {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        fileURLToPath(new URL("./offline-device.ts", import.meta.url)),
        dir,
        phase,
      ],
      { timeout: 15000, encoding: "utf8" },
    );
    assert.equal(
      result.status,
      phase === "save" ? 42 : 0,
      result.stderr || phase,
    );
  }
});

test("two isolated local queues editing the same service retain both versions until review", async () => {
  const base: ServiceDetail = {
    id: "service",
    revision: 1,
    title: "Sunday",
    location: "",
    notes: "",
    serviceTypeId: null,
    updatedAt: "",
    archivedAt: null,
    startTime: null,
    serviceDate: "2027-04-18",
    items: [],
  };
  for (const device of ["one", "two"]) {
    await rememberPlan(device, base);
    await editPlan(device, base.id, "/services/service", "PUT", {
      revision: 1,
      location: "",
      notes: "",
      startTime: null,
      serviceDate: "2027-04-18",
      title: device,
    });
  }
  let server = base;
  let writes = 0;
  const send = async <T>(_path: string, method?: string, body?: unknown) => {
    if (method) {
      writes++;
      server = {
        ...server,
        ...(body as { heading: { title: string } }).heading,
        revision: server.revision + 1,
      };
    }
    return server as T;
  };
  await syncPlans("one", send);
  let review: Review | undefined;
  await syncPlans("two", send, undefined, undefined, (_, next) => {
    review = next;
  });
  assert.ok(review?.differences.length);
  assert.equal(server.title, "one");
  assert.equal(writes, 1);
  assert.equal((await cachedPlan("two", base.id))?.title, "two");
  assert.equal((await pendingPlans("two")).length, 1);
});

const signal = new AbortController().signal;
const song = {
  id: "track",
  name: "Track.wav",
  bytes: 10 * 1024 * 1024,
} as Resource;
const data = (start: number, end: number) =>
  new Uint8Array(end - start + 1).fill(start ? 17 : 11).buffer;
test("interrupted range download resumes on a fresh reader and playback can cross the saved boundary offline", async () => {
  const db = new IDBFactory();
  const cache = new AudioRangeCache(
    new DeviceAudioStore(db, "resume"),
    async (_, start, end) => {
      if (start) throw new TypeError("Disconnected");
      return data(start, end);
    },
  );
  cache.setUser("owner");
  await assert.rejects(
    cache.save([song], signal, () => {}),
    /Disconnected/,
  );
  const partial = (await cache.status()).bytes;
  assert.ok(partial > 0 && partial < song.bytes);
  const requests: number[] = [];
  const resumed = new AudioRangeCache(
    new DeviceAudioStore(db, "resume"),
    async (_, start, end) => {
      requests.push(start);
      return data(start, end);
    },
  );
  resumed.setUser("owner");
  await resumed.save([song], signal, () => {});
  assert.deepEqual(requests, [partial]);
  assert.deepEqual(
    [
      ...new Uint8Array(
        await resumed.range(
          song,
          partial - 1,
          partial,
          signal,
          "playback",
          true,
        ),
      ),
    ],
    [11, 17],
  );
});
test("full storage refuses a download while playback can reuse buffered audio and retry missing ranges after a dropout", async () => {
  const store = new DeviceAudioStore(new IDBFactory(), "full");
  store.putBatch = async () => false;
  let connected = true;
  const player = new AudioRangeCache(store, async (_, start, end) => {
    if (!connected) throw new TypeError("Disconnected");
    return data(start, end);
  });
  player.setUser("owner");
  await assert.rejects(
    player.save([song], signal, () => {}),
    /storage is full/,
  );
  assert.equal((await player.status()).bytes, 0);
  const first = await player.range(song, 0, 120, signal);
  connected = false;
  assert.deepEqual(await player.range(song, 0, 120, signal), first);
  await assert.rejects(
    player.range(song, 9000000, 9000040, signal),
    /Disconnected/,
  );
  connected = true;
  assert.equal(
    (await player.range(song, 9000000, 9000040, signal)).byteLength,
    41,
  );
});

test("Storage and the toolbar count each queued upload once and combine annotations", () => {
  const item = { id: "entry", title: "Service" };
  const info = {
    charts: {
      notes: {
        items: [
          { ...item, count: 2 },
          { ...item, count: 1 },
        ],
      },
      preferences: { count: 0 },
      transpose: [],
    },
    uploads: { items: [item] },
    catalog: {
      jobs: [{ ...item, area: "media", file: { bytes: 1024 }, started: 0 }],
    },
    plans: [item],
    songs: { items: [] },
    slides: { queue: [] },
  };
  const summary = queueSummary(info, { waiting: [] });
  assert.equal(summary.transfers, 2);
  assert.equal(summary.changes, 4);
  assert.equal(summary.total, 6);
  assert.equal(
    summary.groups.flatMap((g) => g.items).filter((entry) => entry.count === 3)
      .length,
    1,
  );
});
