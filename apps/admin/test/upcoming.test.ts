import { canPrepare } from "../src/offline/native-policy";
import { test } from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import type { ServicePlan } from "@church/planning-model";
import {
  defaults,
  selectUpcoming,
  allowAudio,
  preferenceKey,
} from "../src/offline/upcoming";
import {
  readAssignments,
  refreshAssignments,
  enqueueReply,
  visibleAssignments,
  type Assignment,
} from "../src/offline/responses";
import { DeviceAudioStore } from "../src/audio/device-store";
import { AudioRangeCache } from "../src/audio/range-cache";
import type { Resource } from "@church/music-model";
import { retainAssets } from "../src/slides/assets";
import { transaction, prune, cachedAsset } from "../src/slides/asset-store.js";
import { cachedPlan, store } from "../src/offline/plans";

test("automatic downloads respect inclusive local dates, assignments, pins and network policy", () => {
  const plans = [
    "2027-03-01",
    "2027-03-02",
    "2027-03-16",
    "2027-03-17",
    "2027-03-03",
  ].map((serviceDate, i) => ({ id: String(i), serviceDate }) as ServicePlan);
  const assigned = new Set(["0", "1", "2", "3"]);
  const selected = (patch: Partial<typeof defaults>) =>
    selectUpcoming(
      plans,
      assigned,
      { ...defaults, ...patch },
      new Date(2027, 2, 2, 23),
    ).map((p) => p.id);
  assert.deepEqual(selected({}), ["1", "2"]);
  assert.deepEqual(selected({ assigned: false, weeks: 1 }), ["1", "4"]);
  assert.deepEqual(selected({ enabled: false, pins: ["0", "3"] }), ["0", "3"]);
  plans[1].archivedAt = "x";
  plans[2].isTemplate = true;
  assert.deepEqual(selected({}), []);
  assert.equal(allowAudio(defaults, "wifi"), false);
  assert.equal(allowAudio({ ...defaults, audio: true }), false);
  assert.equal(allowAudio({ ...defaults, audio: true }, "cellular"), false);
  assert.equal(allowAudio({ ...defaults, audio: true }, "wifi"), true);
  assert.equal(allowAudio({ ...defaults, audio: true, wifi: false }), true);
});
const a = {
  id: "slot",
  serviceId: "svc",
  serviceTitle: "Sunday",
  revision: 2,
  endsAt: "2099-03-01T12:00:00Z",
  status: "Unconfirmed",
} as Assignment;
const signal = new AbortController().signal;
const get = async <T>() => [a] as T;
test("assignment responses are durable, isolated by account, coalesced, and safe on retry after a lost acknowledgement", async () => {
  const user = "alice";
  await refreshAssignments(user, signal, get);
  await enqueueReply(user, a, "Confirmed");
  await enqueueReply(user, a, "Declined");
  assert.deepEqual((await readAssignments("other")).pending, []);
  const data = await readAssignments(user);
  assert.equal(data.pending.length, 1);
  assert.equal(visibleAssignments(data, Date.now())[0].status, "Declined");
  assert.deepEqual(visibleAssignments(data, Date.parse(a.endsAt)), []);
  let puts = 0;
  const request = async <T>(path: string, method?: string, body?: unknown) => {
    if (method === "PUT") {
      assert.equal(path, "/auth/assignments/slot");
      assert.deepEqual(body, { revision: 2, status: "Declined" });
      puts++;
      throw new TypeError();
    }
    return [puts ? { ...a, revision: 3, status: "Declined" } : a] as T;
  };
  await assert.rejects(refreshAssignments(user, signal, request));
  assert.equal((await readAssignments(user)).pending.length, 1);
  const synced = await refreshAssignments(user, signal, request);
  assert.equal(puts, 1);
  assert.equal(synced.pending.length, 0);
  assert.equal(synced.items[0].status, "Declined");
});
test("a reassigned or revised role is never overwritten on reconnect", async () => {
  await refreshAssignments("bob", signal, get);
  await enqueueReply("bob", a, "Confirmed");
  const data = await refreshAssignments(
    "bob",
    signal,
    async <T>(_path: string, method?: string) => {
      assert.equal(method, "GET");
      return [{ ...a, revision: 4 }] as T;
    },
  );
  assert.equal(data.rejected, true);
  assert.deepEqual(data.pending, []);
});
test("manual audio downloads survive expiry of automatic copies", async () => {
  const cache = new AudioRangeCache(
    new DeviceAudioStore(indexedDB, "auto-test"),
    async (_, start, end) => new ArrayBuffer(end - start + 1),
  );
  cache.setUser("u");
  const files = ["auto", "manual"].map(
    (id) => ({ id, name: id, bytes: 128 }) as Resource,
  );
  await cache.save(files, signal, () => {}, undefined, true);
  await cache.save([files[1]], signal, () => {});
  await cache.save(files, signal, () => {}, undefined, true);
  await cache.expireAutomatic("u", ["manual", "auto"], Date.now() + 1);
  assert.deepEqual(
    (await cache.status()).files.map((f) => f.id),
    ["manual"],
  );
});
test("shared slide assets are retained until the last pin is released", async () => {
  const url = "/api/media/assets/shared";
  await transaction((s) => {
    s.put({ url, blob: new Blob(["data"]), accessed: 1 });
  });
  await retainAssets("a", new Set([url]));
  await retainAssets("b", new Set([url]));
  await retainAssets("a", new Set());
  await prune();
  assert.equal((await cachedAsset(url, Infinity))?.size, 4);
  await retainAssets("b", new Set());
  await prune();
  assert.equal(await cachedAsset(url), undefined);
});
test("pinned plans survive normal retention", async () => {
  const local = globalThis.localStorage;
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) =>
          k === preferenceKey("p") ? '{"pins":["s"]}' : null,
      },
    });
    await store(
      "p",
      (a) => {
        a.plans.s = {
          accessed: 1,
          base: { id: "s" } as import("@church/planning-model").ServiceDetail,
          copies: {},
        };
      },
      true,
    );
    assert.equal((await cachedPlan("p", "s"))?.id, "s");
  } finally {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: local,
    });
  }
});

test("native sync requires a live session for the exact saved account", () => {
  const user = {
    id: "alice",
    userType: "User" as const,
    appAccess: ["plans"],
    name: "Alice",
  };
  assert.equal(canPrepare(user, user), true);
  assert.equal(canPrepare(user, { ...user, id: "bob" }), false);
  assert.equal(canPrepare(user, { ...user, mustChangePassword: true }), false);
});
