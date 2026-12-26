import assert from "node:assert/strict";
import { test } from "node:test";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import {
  defaultStyle,
  mediaThumbnailUrl,
  mediaUrl,
  type Room,
} from "@church/slides-model";
import type { ServicePlan } from "@church/planning-model";
import {
  emptyOutput,
  localCue,
  OfflinePresentations,
} from "../src/slides/offline-presentation";
import { advanceOutput } from "../src/slides/local-outputs";
import { cachedAsset } from "../src/slides/asset-store.js";
import { offlineAccountKey, readOfflineAccount } from "../src/offline/account";

const plan = {
  id: "service",
  title: "Sunday",
  serviceDate: "2026-11-29",
} as ServicePlan;
const audit = { updatedBy: "Operator", updatedAt: "2026-11-29T12:00:00.000Z" };
const room: Room = {
  service: { id: plan.id, title: plan.title, revision: 1, archivedAt: null },
  live: { key: "live:service", revision: 10, data: emptyOutput, ...audit },
  peers: [],
  items: [
    {
      id: "item",
      title: "Welcome",
      kind: "welcome",
      arrangementId: null,
      sourceHash: "",
      lines: [],
      warnings: [],
      record: { key: "item", revision: 1, data: null, ...audit },
      style: defaultStyle,
      slides: [
        { id: "first", text: "Welcome", section: "" },
        { id: "next", text: "Good morning", section: "" },
      ],
    },
  ],
};

test("saved Slides decks survive reopening, are private to the account and expire after last use", async () => {
  const factory = new IDBFactory();
  const day = 24 * 60 * 60 * 1000;
  let now = Date.now();
  const initial = new OfflinePresentations(factory, () => now);
  await initial.put("user-a", plan, room);
  await initial.put(
    "user-a",
    { ...plan, id: "other" },
    { ...room, service: { ...room.service, id: "other" } },
  );
  const reopened = new OfflinePresentations(factory, () => now);
  now += 13 * day;
  assert.equal(await reopened.get("user-b", plan.id), null);
  assert.deepEqual(await reopened.get("user-a", plan.id), room);
  now += 2 * day;
  assert.deepEqual(await reopened.list("user-a"), [plan]);
  now += 12 * day;
  assert.deepEqual(await reopened.list("user-a"), []);
  assert.equal(await reopened.get("user-a", plan.id), null);
});

test("offline cues advance the output and confidence monitor without modifying server state", () => {
  const first = localCue(room, emptyOutput, {
    itemId: "item",
    slideId: "first",
  });
  assert.ok(first);
  assert.equal(first.text, "Welcome");
  assert.equal(first.confidence?.nextLine, "Good morning");
  const black = localCue(room, first, { blank: true });
  assert.ok(black?.blank);
  assert.equal(black.confidence, first.confidence);
  const second = localCue(room, black, { itemId: "item", slideId: "next" });
  assert.equal(second?.blank, false);
  assert.equal(
    second?.confidence?.itemStartedAt,
    first.confidence?.itemStartedAt,
  );
  assert.deepEqual(room.live.data, emptyOutput);
  assert.equal(
    localCue(room, first, { itemId: "item", slideId: "missing" }),
    null,
  );
  assert.equal(
    localCue(
      { ...room, service: { ...room.service, isTemplate: true } },
      first,
      { blank: true },
    ),
    null,
  );
});

test("an offline output can cue and take the next service item without a controller", () => {
  const secondItem = { ...room.items[0], id: "reading" };
  const deck = { ...room, items: [...room.items, secondItem] };
  const live = localCue(deck, emptyOutput, {
    itemId: "item",
    slideId: "next",
  })!;
  const selected = advanceOutput(
    deck,
    live,
    { itemId: "item", slideId: "next", armed: null },
    1,
  );
  assert.ok(selected);
  assert.equal(selected.output, live);
  assert.deepEqual(selected.cursor, {
    itemId: "reading",
    slideId: "first",
    armed: 1,
  });
  const taken = advanceOutput(deck, selected.output, selected.cursor, 1);
  assert.equal(taken?.output.itemId, "reading");
  assert.equal(taken?.output.text, "Welcome");
  assert.equal(taken?.output.confidence?.nextLine, "Good morning");
  assert.equal(taken?.cursor.armed, null);
});

test("a Slides-only account can be restored offline", () => {
  const storage = {
    getItem: (key: string) =>
      key === offlineAccountKey
        ? JSON.stringify({
            id: "operator",
            name: "Operator",
            userType: "User",
            appAccess: ["slides"],
          })
        : null,
  };
  assert.deepEqual(readOfflineAccount(storage)?.appAccess, ["slides"]);
});

test("clearing Slides removes unshared cached presentation media and retains other accounts' media", async () => {
  const snapshots = new OfflinePresentations(new IDBFactory());
  const keep = { id: "keep", kind: "video" } as const;
  const remove = { id: "remove", kind: "video" } as const;
  const withVideo = (video: typeof keep | typeof remove): Room => ({
    ...room,
    items: room.items.map((item) => ({
      ...item,
      style: { ...item.style, backgroundMedia: video },
    })),
  });
  await snapshots.put("alice", plan, withVideo(remove));
  await snapshots.put("bob", plan, withVideo(keep));
  await cachedAsset(mediaUrl(remove));
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("epsilon-slides-assets", 1);
    request.onsuccess = () => {
      const tx = request.result.transaction("assets", "readwrite");
      const assets = tx.objectStore("assets");
      for (const url of [
        mediaUrl(keep),
        mediaThumbnailUrl(keep),
        mediaUrl(remove),
        mediaThumbnailUrl(remove),
        "/assets/sample-font.woff2",
      ])
        assets.put({ url, blob: new Blob(["sample"]), accessed: Date.now() });
      tx.oncomplete = () => {
        request.result.close();
        resolve();
      };
      tx.onabort = () => {
        request.result.close();
        reject(tx.error);
      };
    };
    request.onerror = () => reject(request.error);
  });

  const sibling = { ...plan, id: "sibling" };
  await snapshots.put("alice", sibling, {
    ...withVideo(remove),
    service: { ...room.service, id: sibling.id },
  });
  await snapshots.clear("alice", sibling.id);
  assert.equal(await snapshots.get("alice", sibling.id), null);
  assert.ok(await snapshots.get("alice", plan.id));
  assert.ok(await cachedAsset(mediaUrl(remove)));
  assert.ok(await cachedAsset(mediaThumbnailUrl(remove)));
  await snapshots.clear("alice");

  assert.equal(await snapshots.get("alice", plan.id), null);
  assert.ok(await snapshots.get("bob", plan.id));
  assert.equal(await cachedAsset(mediaUrl(remove)), undefined);
  assert.equal(await cachedAsset(mediaThumbnailUrl(remove)), undefined);
  assert.ok(await cachedAsset(mediaUrl(keep)));
  assert.ok(await cachedAsset(mediaThumbnailUrl(keep)));
  assert.ok(await cachedAsset("/assets/sample-font.woff2"));
});

test("Slides playlist metadata survives live snapshot updates and remains account-specific", async () => {
  const factory = new IDBFactory();
  const store = new OfflinePresentations(factory);
  const catalog = {
    songs: {},
    media: {
      intro: {
        id: "media:intro",
        mime: "audio/mpeg",
        name: "Intro",
        bytes: 400,
        kind: "practice" as const,
      },
    },
  };
  await store.put("user-a", plan, room);
  await store.saveAudio("user-a", plan.id, catalog);
  await store.put("user-a", plan, {
    ...room,
    live: { ...room.live, revision: 12 },
  });
  const reopened = new OfflinePresentations(factory);
  assert.deepEqual(await reopened.audio("user-a", plan.id), catalog);
  assert.equal(await reopened.audio("user-b", plan.id), undefined);
});
