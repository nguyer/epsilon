import { rememberPlan, store } from "../src/offline/plans";
import type { ServiceDetail } from "@church/planning-model";
import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { DeviceAudioStore } from "../src/audio/device-store";
import { AudioRangeCache } from "../src/audio/range-cache";
import { availableBytes, GB } from "../src/offline/capacity";
import { candidates, reclaim } from "../src/offline/reclaim";
import { incremental } from "../src/offline/delta";
import { syncDictionary } from "@church/planning-model";
import { blobChecksum, checksum } from "../src/offline/integrity";
import type { Resource } from "@church/music-model";

test("offline admission honors both physical space and the user allowance", () => {
  assert.equal(availableBytes(GB, 0, 7 * GB), 7 * GB);
  assert.equal(availableBytes(GB, 2, 3 * GB), GB);
  assert.equal(availableBytes(GB, 0.5, 4 * GB), 0);
  assert.equal(availableBytes(GB, 3, 30), 30);
});
test("only past automatic services are reclaimed, oldest first", () => {
  const row = { date: "2026-05-01", automatic: true };
  assert.deepEqual(
    candidates(
      [
        { ...row, id: "newer" },
        { ...row, id: "older", date: "2025-05-01" },
        { ...row, id: "draft", pending: true },
        { ...row, id: "manual", automatic: false },
        { ...row, id: "pinned" },
        { ...row, id: "today", date: "2026-05-03" },
      ],
      new Set(["pinned"]),
      "2026-05-03",
    ).map((x) => x.id),
    ["older", "newer"],
  );
});
test("bad delta digest falls back to a full authorized response", async () => {
  const base = [{ id: "a", value: "a".repeat(150) }];
  let requests = 0;
  const result = await incremental(
    "/songs",
    base,
    undefined,
    async (_url, options) => {
      if (++requests === 1) {
        assert.ok(new Headers(options?.headers).has("X-Epsilon-Rows"));
        return Response.json([0], { headers: { "x-epsilon-digest": "bad" } });
      }
      assert.ok(!options?.headers);
      return Response.json([]);
    },
  );
  assert.equal(requests, 2);
  assert.deepEqual(result, []);
  assert.ok(
    [
      ...syncDictionary(
        Array.from({ length: 2000 }, (_, id) => ({
          id,
          value: "x".repeat(100),
        })),
      ).keys(),
    ].join(",").length <= 5600,
  );
});
test("checksums cover multiple video slices and detect same-size changes", async () => {
  const data = new Uint8Array(5 * 1024 * 1024);
  const sum = await blobChecksum(new Blob([data]));
  assert.equal(sum, checksum(data.buffer));
  data[data.length - 1] = 1;
  assert.notEqual(sum, checksum(data.buffer));
});
test("repair bypasses playback memory and fetches only corrupt audio ranges", async () => {
  const factory = new IDBFactory();
  const store = new DeviceAudioStore(factory, "damage");
  const calls: number[] = [];
  const player = new AudioRangeCache(store, async (_, start, end) => {
    calls.push(start);
    return new Uint8Array(end - start + 1).fill(7).buffer;
  });
  player.setUser("a");
  const file = { id: "stem", name: "Bass.wav", bytes: 1400000 } as Resource;
  const signal = new AbortController().signal;
  await player.save([file], signal, () => {});
  const [record] = (await player.status()).files;
  const key = record.key + ":1";
  await new Promise<void>((resolve, reject) => {
    const open = factory.open("damage");
    open.onsuccess = () => {
      const tx = open.result.transaction("blocks", "readwrite");
      const blocks = tx.objectStore("blocks");
      const read = blocks.get(key);
      read.onsuccess = () => {
        new Uint8Array(read.result.data)[13] = 12;
        blocks.put(read.result);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    };
  });
  assert.deepEqual(await player.verify([file], signal), ["Bass.wav"]);
  assert.deepEqual(await player.verify([file], signal, true), []);
  assert.deepEqual(calls, [0, 65536]);
  assert.deepEqual(await player.verify([file], signal), []);
  assert.equal((await player.status()).files[0].automaticAt, undefined);
});

test("space pressure preserves manual service downloads, local edits and the active service", async () => {
  const id = "cleanup-user";
  for (const key of ["automatic", "manual", "pending", "active"]) {
    const plan = {
      id: key,
      title: key,
      revision: 1,
      items: [],
      serviceDate: "2021-01-01",
    } as unknown as ServiceDetail;
    await rememberPlan(id, plan, key !== "manual");
    if (key === "pending")
      await store(
        id,
        (a) => {
          a.plans[key].local = plan;
        },
        true,
      );
  }
  await reclaim(id, 100000, "active");
  assert.deepEqual(await store(id, (a) => Object.keys(a.plans).sort()), [
    "active",
    "manual",
    "pending",
  ]);
});

import {
  day,
  verificationHistory,
  fingerprint,
  setPerforming,
  performanceActive,
  watchPerformance,
  pendingRepairs,
  saveRepairs,
} from "../src/offline/verification";

test("download verification survives reloads, respects drafts and runs after changes or a day", () => {
  const data = new Map<string, string>();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => data.get(k),
      setItem: (k: string, v: string) => data.set(k, v),
    },
  });
  try {
    const row = {
      id: "service",
      title: "Sunday",
      date: "",
      plan: true,
      tracks: 1,
      saved: 0,
      signature: fingerprint([1, []]),
    };
    const history = verificationHistory("a");
    assert.ok(history.due(row));
    history.record(row, 100);
    const next = verificationHistory("a");
    assert.equal(next.due(row, 100 + day - 1), false);
    assert.ok(next.due(row, 100 + day));
    assert.equal(next.due({ ...row, pending: true }, 100 + day), false);
    assert.ok(next.due({ ...row, signature: fingerprint([1, ["bass"]]) }, 101));
    assert.ok(verificationHistory("b").due(row, 101));
    saveRepairs("a", new Set([row.id]));
    assert.ok(pendingRepairs("a").has(row.id));
    assert.equal(pendingRepairs("b").size, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
test("automatic checks wait for all overlapping playback to end", () => {
  const a = {},
    b = {},
    states: boolean[] = [];
  const off = watchPerformance(() => states.push(performanceActive()));
  setPerforming(a, true);
  setPerforming(b, true);
  setPerforming(a, false);
  assert.equal(performanceActive(), true);
  setPerforming(b, false);
  off();
  assert.deepEqual(states, [true, false]);
});
test("large media verification can be interrupted", async () => {
  await assert.rejects(blobChecksum(new Blob(["asset"]), AbortSignal.abort()), {
    name: "AbortError",
  });
});
