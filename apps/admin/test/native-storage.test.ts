import { albumImage, warmArtwork } from "../src/offline/album-art";
import { refreshPhotos, readPhotos } from "../src/offline/directory-photos";
import { enqueue, localBytes, transfers } from "../src/offline/transfers";
import { songInput } from "@church/music-model";
import {
  restoreNotes,
  readNoteActivity,
} from "../src/musician/chart-note-store";
import { syncTranspose } from "../src/offline/chart-queue";
import { test } from "node:test";
import assert from "node:assert/strict";
import { useStoragePort, nativeUsage } from "../src/platform/files";
import type { StorageCommand } from "../src/platform";
import {
  appStorage,
  loadPreferences,
  flushPreferences,
} from "../src/platform/preferences";
import { NativeAudioStore } from "../src/audio/native-store";
import {
  OfflineServiceStore,
  type SavedService,
  type SavedPractice,
} from "../src/offline/store";
import {
  OfflinePresentations,
  emptyOutput,
} from "../src/slides/offline-presentation";
import {
  cachedAsset,
  putAsset,
  storeGeneratedThumbnail,
  clearPresentationMedia,
  nativeAssetSizes,
  nativeMovie,
} from "../src/slides/assets";
import type { Room } from "@church/slides-model";
import type { ServicePlan } from "@church/planning-model";

test("native storage survives reopening, isolates users and commits complete resources", async (t) => {
  const { port1, port2 } = new MessageChannel();
  t.after(() => {
    port1.close();
    port2.close();
  });
  const disk = new Map<string, Buffer>(),
    staged = new Map<string, Buffer>();
  let fail = "";
  port1.onmessage = ({
    data,
  }: {
    data: { id: number; command: StorageCommand };
  }) => {
    const { store, key, offset = 0, action, last, data: body } = data.command;
    const path = store + "/" + key;
    const files = [...disk.keys()].filter((k) => k.startsWith(store + "/"));
    let value: unknown = true;
    if (action === "write" && path === fail) {
      port1.postMessage({ id: data.id, error: true });
      return;
    }
    switch (action) {
      case "list":
        value = files.map((k) => k.split("/")[1]);
        break;
      case "usage":
        value = files.reduce((n, f) => n + disk.get(f)!.length, 0);
        break;
      case "write": {
        const bytes = Buffer.from(body!, "base64");
        assert.ok(bytes.length <= 384 * 1024);
        const old = offset ? staged.get(path)! : Buffer.alloc(0);
        assert.equal(old.length, offset);
        const next = Buffer.concat([old, bytes]);
        if (last) {
          disk.set(path, next);
          staged.delete(path);
        } else staged.set(path, next);
        break;
      }
      case "read": {
        const content = disk.get(path);
        value = content
          ? {
              data: content
                .subarray(offset, offset + 384 * 1024)
                .toString("base64"),
              size: content.length,
            }
          : null;
        break;
      }
      case "remove":
        disk.delete(path);
        break;
    }
    port1.postMessage({ id: data.id, value });
  };
  useStoragePort(port2);
  await refreshPhotos(
    "alice",
    "people",
    [{ id: "bob", photoVersion: "one" }],
    true,
    new AbortController().signal,
    async () => "thumbnail",
  );
  const prefs = appStorage();
  prefs.setItem("annotation:1", "título");
  prefs.setItem(
    "epsilon.chart-notes.v2:alice:arr-1:chart:abc:10",
    JSON.stringify({
      title: "Canto",
      records: [],
      pending: [["22222222-2222-4222-8222-222222222222", null]],
      migrated: [],
    }),
  );
  prefs.setItem("epsilon.offline.account.v1", "alice");
  await flushPreferences();
  await loadPreferences();
  assert.equal(prefs.getItem("annotation:1"), "título");
  restoreNotes("alice");
  assert.equal(readNoteActivity("alice").items[0].title, "Canto");
  assert.equal(readNoteActivity("bob").pending, 0);
  prefs.removeItem("epsilon.offline.account.v1");
  await flushPreferences();
  assert.ok(!disk.has("prefs/identity"));
  const audio = new NativeAudioStore();
  const file = {
    key: "alice:id:5",
    user: "alice",
    id: "id",
    name: "mix",
    blocks: 2,
    savedBlocks: 0,
    bytes: 5,
    savedBytes: 0,
  };
  const one = {
    key: file.key + ":0",
    file: file.key,
    data: new Uint8Array([1, 2]).buffer,
  };
  const two = {
    key: file.key + ":1",
    file: file.key,
    data: new Uint8Array([3, 4, 5]).buffer,
  };
  assert.ok(await audio.put(one, file));
  assert.equal(await audio.markDownloaded(file.key), false);
  assert.ok(await audio.putBatch([one, two], file));
  assert.ok(await audio.markDownloaded(file.key));
  assert.equal((await audio.files("alice"))[0].savedBytes, 5);
  assert.deepEqual(await audio.files("bob"), []);
  assert.deepEqual(await new NativeAudioStore().get(two.key), two.data);
  await audio.clear("bob");
  assert.equal((await audio.blockKeys(file.key)).size, 2);
  await audio.clear("alice", ["id"]);
  assert.equal(await audio.get(one.key), null);
  const charts = new OfflineServiceStore();
  const pdfs = { a: new Blob(["pdf"]) };
  const record = {
    user: "alice",
    key: "alice:s",
    version: 1,
    savedAt: new Date().toISOString(),
    service: { id: "s", items: [] },
    songs: {},
    preferences: {},
    pdfs,
  } as unknown as SavedService;
  await charts.put(record);
  await charts.updatePreference("alice", "s", "item", 3, true);
  assert.equal(await charts.remove("alice", "s", true), 1);
  const reopened = await new OfflineServiceStore().get("alice", "s");
  assert.equal(await (reopened!.pdfs.a as Blob).text(), "pdf");
  assert.equal(reopened!.preferences.item, 3);
  const requests: unknown[] = [];
  await syncTranspose(
    "alice",
    true,
    () => {},
    new AbortController().signal,
    new OfflineServiceStore(),
    async <T>(path: string, method?: string, body?: unknown) => {
      requests.push([path, method, body]);
      return {} as T;
    },
  );
  assert.deepEqual(requests, [
    ["/chart-preferences/services/s/items/item", "PATCH", { capo: 3 }],
  ]);
  const synced = await charts.get("alice", "s");
  assert.deepEqual(synced?.pendingPreferences, {});
  assert.equal(await (synced!.pdfs.a as Blob).text(), "pdf");
  await charts.putPractice({
    user: "alice",
    key: "alice:song",
    song: { id: "song", arrangements: [{ id: "a", resources: [] }] },
    pdfs,
  } as unknown as SavedPractice);
  assert.deepEqual(await readPhotos("alice"), { "bob:one": "thumbnail" });
  assert.equal((await charts.listPractice("alice")).length, 1);
  await charts.removePractice("alice", "song", "a");
  assert.equal((await charts.listPractice("alice")).length, 0);
  const deck = new OfflinePresentations();
  const plan = { id: "s", title: "Sunday" } as ServicePlan;
  const room = {
    service: { id: "s" },
    items: [],
    live: { data: emptyOutput },
    peers: [],
  } as unknown as Room;
  await deck.put("alice", plan, room);
  assert.deepEqual(await new OfflinePresentations().get("alice", "s"), room);
  assert.equal(await deck.get("bob", "s"), null);
  await deck.clear("alice", "s");
  assert.deepEqual(await deck.list("alice"), []);
  const bytes = new Uint8Array(900000).fill(235);
  const stagedFile = await enqueue(
    "alice",
    { id: "s", ...songInput.parse({ title: "Native" }), arrangements: [] },
    "a",
    "C",
    "stem",
    new File([bytes], "Keys.wav"),
  );
  assert.equal((await transfers("alice"))[0].id, stagedFile.id);
  assert.equal((await transfers("bob")).length, 0);
  assert.deepEqual(
    await (
      await localBytes(stagedFile.id, 0, bytes.length, "audio/wav")
    ).arrayBuffer(),
    bytes.buffer,
  );
  const video = new Blob([bytes], { type: "video/mp4" });
  await putAsset("v", video, "revision");
  const movie = await nativeMovie("v", video, "revision");
  assert.equal(movie?.ext, "mp4");
  assert.match(movie!.key, /^[a-f0-9]{32}$/);
  assert.deepEqual(await nativeMovie("v", video, "revision"), movie);
  assert.equal(await nativeMovie("v", video, "stale"), undefined);
  await storeGeneratedThumbnail("still", "v", new Blob(["image"]));
  assert.equal((await nativeAssetSizes()).length, 2);
  fail = "assets/index";
  await assert.rejects(putAsset("v", new Blob(["interrupted"])));
  fail = "";
  assert.deepEqual(await (await cachedAsset("v"))!.arrayBuffer(), bytes.buffer);
  assert.ok((await nativeUsage()) >= bytes.length);
  await clearPresentationMedia(new Set(["still"]), new Set(["still", "v"]));
  assert.equal(await cachedAsset("v"), undefined);
  assert.equal(await nativeMovie("v", video), undefined);
  assert.equal(await (await cachedAsset("still"))!.text(), "image");
  const { learned } = await import("../src/slides/resource-fingerprint");
  const { storeVerifiedAsset } = await import("../src/slides/assets");
  learned(video, "x".repeat(44));
  fail = "assets/index";
  await assert.rejects(storeVerifiedAsset("incoming", video, 1));
  fail = "";
  assert.equal(await cachedAsset("incoming"), undefined);
  assert.equal(await storeVerifiedAsset("incoming", video, 1), true);
  assert.equal(await storeVerifiedAsset("incoming", video, 1), false);
  assert.equal((await cachedAsset("incoming"))?.size, video.size);
  await clearPresentationMedia(new Set(), new Set(["incoming"]));
  const art = { arrangementId: "a", version: "one" };
  const download = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response("art", { headers: { "Content-Type": "image/jpeg" } }),
  );
  await warmArtwork("alice", [art], new AbortController().signal);
  await clearPresentationMedia(new Set());
  await warmArtwork("alice", [art], new AbortController().signal);
  assert.equal(await (await albumImage("alice", art, true))?.text(), "art");
  assert.equal(await albumImage("bob", art, true), undefined);
  assert.equal(download.mock.callCount(), 1);
});
