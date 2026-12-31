import { slideAudioActionsInput } from "@church/slides-model";
import "fake-indexeddb/auto";
import { arrangementInput, songInput } from "@church/music-model";
import { chartChangedWarning } from "@church/slides-model";
import {
  saveLibraryEdit,
  pendingSongs,
  discardSong,
} from "../src/offline/songs";
import { withLocalLyrics } from "../src/slides/local-lyrics";
import { localRoom } from "../src/slides/local-room";
import type { ServiceDetail } from "@church/planning-model";
import { restoreSlideOrder } from "../src/offline/plans";
import {
  syncDraft,
  editRoom,
  reconcileDraft,
  SlideConflict,
  type SlideChange,
} from "../src/slides/slide-drafts";
import { initialFrame, payload } from "../src/slides/editor-state";

import assert from "node:assert/strict";
import { test } from "node:test";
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
  // An automatic check must not extend the lifetime of an unused deck.
  assert.ok(await reopened.get("user-a", "other", false));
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
    // The editor has selected another slide. Navigation still crosses the live boundary.
    { itemId: "item", slideId: "first", armed: null },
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

function changeText(text: string): Extract<SlideChange, { kind: "slides" }> {
  return {
    kind: "slides",
    revision: 1,
    sourceHash: "",
    data: payload(room.items[0], {
      style: defaultStyle,
      slides: [{ id: "9c442774-668b-487b-b297-11c283374600", text }],
    }),
  };
}

test("offline autosaves survive reload, expiration, snapshots and clearing until the exact draft syncs", async () => {
  const factory = new IDBFactory();
  const storage = new OfflinePresentations(factory, () => 1);
  await storage.put("a", plan, room);
  const original = await storage.edit(
    "a",
    plan.id,
    room.items[0],
    changeText("Hello"),
  );
  const latest = await storage.edit(
    "a",
    plan.id,
    room.items[0],
    changeText("Bienvenidos"),
  );
  await storage.put("a", plan, room);
  const reopened = new OfflinePresentations(factory, () => 31 * 86400000);
  assert.deepEqual(await reopened.list("a"), [plan]);
  assert.equal(await reopened.clear("a", plan.id), false);
  assert.deepEqual(await reopened.pending("b"), []);
  assert.equal(
    await reopened.resolve("a", original.draft.version, room),
    false,
  );
  const local = await reopened.get("a", plan.id);
  assert.ok(local);
  assert.equal(
    initialFrame(local.items[0]).document.slides[0].text,
    "Bienvenidos",
  );
  assert.equal(
    localCue(local, emptyOutput, {
      itemId: "item",
      slideId: local.items[0].slides[0].id,
    })?.text,
    "Bienvenidos",
  );
  const [entry] = await reopened.pending("a");
  assert.equal(entry.draft.changes.length, 1);
  let server = room;
  const synced = await syncDraft(
    entry,
    async () => server,
    async (path, body) => {
      assert.equal(path, "/services/service/items/item");
      const { kind, ...expected } = changeText("Bienvenidos");
      assert.deepEqual(body, expected);
      server = structuredClone(latest.room);
      server.items[0].record.revision++;
    },
  );
  assert.equal(await reopened.resolve("a", entry.draft.version, synced), true);
  assert.deepEqual(await reopened.pending("a"), []);
  assert.equal((await reopened.get("a", plan.id))?.items[0].record.revision, 2);
  assert.equal(await reopened.clear("a", plan.id), true);
});

test("conflicts are detected before writing and a retry skips slides accepted before a disconnect", async () => {
  const storage = new OfflinePresentations(new IDBFactory());
  await storage.put("a", plan, room);
  const first = await storage.edit(
    "a",
    plan.id,
    room.items[0],
    changeText("Title"),
  );
  const entry = await storage.edit("a", plan.id, room.items[0], {
    kind: "audio-actions",
    data: { playlist: [], fadeSeconds: 3 },
    revision: 0,
  });
  let server = structuredClone(room);
  server.items[0].audioRevision = 2;
  server.items[0].audioActions = { playlist: [], fadeSeconds: 6 };
  const paths: string[] = [];
  await assert.rejects(
    syncDraft(
      entry,
      async () => server,
      async (path) => {
        paths.push(path);
      },
    ),
    SlideConflict,
  );
  assert.equal(paths.length, 0);
  server = structuredClone(room);
  await assert.rejects(
    syncDraft(
      entry,
      async () => server,
      async (path) => {
        paths.push(path);
        server = structuredClone(first.room);
        server.items[0].record.revision = 2;
        throw new TypeError("offline");
      },
    ),
    TypeError,
  );
  assert.equal((await storage.pending("a")).length, 1);
  await syncDraft(
    entry,
    async () => server,
    async (path) => {
      paths.push(path);
      server = entry.room;
    },
  );
  assert.deepEqual(paths, [
    "/services/service/items/item",
    "/services/service/items/item/audio-actions",
  ]);
  for (const remote of [
    { ...room, items: [] },
    { ...room, service: { ...room.service, archivedAt: "today" } },
    { ...room, items: [{ ...room.items[0], sourceHash: "changed" }] },
    {
      ...room,
      items: [
        {
          ...room.items[0],
          record: {
            ...room.items[0].record,
            revision: 2,
            data: changeText("Different").data,
          },
        },
      ],
    },
  ]) {
    await assert.rejects(
      syncDraft(
        entry,
        async () => remote,
        async () => assert.fail(),
      ),
      SlideConflict,
    );
  }
});

test("song layout edits keep the chart source and update repeated occurrences without sharing cues", async () => {
  const storage = new OfflinePresentations(new IDBFactory());
  const song = {
    ...room.items[0],
    kind: "song",
    arrangementId: "arr",
    sourceHash: "original",
    lines: [{ text: "Line", section: "Verse", index: 0, boundary: true }],
  };
  await storage.put("a", plan, {
    ...room,
    items: [song, { ...song, id: "repeat" }],
  });
  const style = { ...song.style, fontSize: 52 };
  await storage.edit("a", plan.id, song, {
    kind: "slides",
    sourceHash: song.sourceHash,
    revision: 1,
    data: style,
  });
  const { room: local } = await storage.edit("a", plan.id, song, {
    kind: "audio-actions",
    revision: 0,
    data: { playlist: [], fadeSeconds: 2, sourceHash: song.sourceHash },
  });
  assert.equal(local.items[1].style.fontSize, 52);
  assert.equal(local.items[1].slides[0].text, "Line");
  assert.equal(local.items[1].audioActions, undefined);
  assert.equal(local.items[0].audioActions?.fadeSeconds, 2);
  await assert.rejects(
    storage.edit("a", plan.id, song, {
      kind: "slides",
      sourceHash: "different",
      revision: 1,
      data: style,
    }),
    SlideConflict,
  );
  assert.equal((await storage.pending("a"))[0].draft.changes.length, 2);
});

test("editing slide content retains the local plan order, revision and removals", () => {
  const other = { ...room.items[0], id: "other" };
  const latest = restoreSlideOrder(
    {
      ...room,
      service: { ...room.service, revision: 7 },
      items: [other, ...room.items],
    },
    {
      ...room,
      items: [
        { ...room.items[0], slides: [] },
        other,
        { ...other, id: "removed" },
      ],
    },
  );
  assert.equal(latest.service.revision, 7);
  assert.deepEqual(
    latest.items.map((i) => i.id),
    ["other", "item"],
  );
  assert.deepEqual(latest.items[1].slides, []);
});

function textDeck(texts: string[], revision = 1) {
  const base = structuredClone(room);
  const item = base.items[0];
  const slides = texts.map((text, i) => ({
    text,
    id: "933d8164-1876-410b-ab42-4413ba92300" + i,
  }));
  item.record = {
    ...item.record,
    revision,
    data: { style: defaultStyle, slides },
  };
  item.slides = slides.map((s) => ({ ...s, section: "" }));
  return base;
}
function deckChange(texts: string[]): SlideChange {
  return {
    kind: "slides",
    data: textDeck(texts).items[0].record.data,
    sourceHash: "",
    revision: 1,
  };
}
test("independent slide edits merge after repeated autosaves and a cold restart", async () => {
  const factory = new IDBFactory();
  const store = new OfflinePresentations(factory);
  const original = textDeck(["Alpha", "Beta"]);
  await store.put("u", plan, original);
  for (const text of ["Draft", "Final"])
    await store.edit(
      "u",
      plan.id,
      original.items[0],
      deckChange([text, "Beta"]),
    );
  const [entry] = await new OfflinePresentations(factory).pending("u");
  let server = textDeck(["Alpha", "Remote"], 7);
  const writes: unknown[] = [];
  const result = await syncDraft(
    entry,
    async () => server,
    async (_, body) => {
      writes.push(body);
      server = textDeck(["Final", "Remote"], 8);
    },
  );
  assert.equal(writes.length, 1);
  const patch = writes[0] as {
    revision: number;
    data: { slides: { text: string }[] };
  };
  assert.equal(patch.revision, 7);
  assert.deepEqual(
    patch.data.slides.map((s) => s.text),
    ["Final", "Remote"],
  );
  assert.equal(result.items[0].record.revision, 8);
});
test("review a slide collision, preserve a separate edit, and persist keep-both only once", async () => {
  const base = textDeck(["Alpha", "Beta", "Gamma"]);
  const local = editRoom(
    base,
    undefined,
    base.items[0],
    deckChange(["Mine", "Beta", "Local"]),
  );
  const remote = textDeck(["Theirs", "Server", "Gamma"], 4);
  assert.throws(
    () => reconcileDraft(local, remote),
    (e) =>
      e instanceof SlideConflict &&
      e.differences.length === 1 &&
      !!e.differences[0].both,
  );
  const texts = (p: typeof local) => p.room.items[0].slides.map((s) => s.text);
  assert.deepEqual(texts(reconcileDraft(local, remote, ["local"])), [
    "Mine",
    "Server",
    "Local",
  ]);
  assert.deepEqual(texts(reconcileDraft(local, remote, ["server"])), [
    "Theirs",
    "Server",
    "Local",
  ]);
  const both = reconcileDraft(local, remote, ["both"]);
  assert.deepEqual(texts(both), ["Theirs", "Mine", "Server", "Local"]);
  assert.equal(new Set(both.room.items[0].slides.map((s) => s.id)).size, 4);
  const committed = structuredClone(both.room);
  committed.items[0].record.revision++;
  assert.equal(reconcileDraft(both, committed).draft.changes.length, 0);
});

test("an applied slide decision survives restart, rejects stale review and checks later server changes", async () => {
  const factory = new IDBFactory(),
    store = new OfflinePresentations(factory);
  const base = textDeck(["A", "B"]);
  await store.put("alice", plan, base);
  const local = await store.edit(
    "alice",
    plan.id,
    base.items[0],
    deckChange(["Mine", "B"]),
  );
  const remote = textDeck(["Server", "B"], 3);
  const resolved = reconcileDraft(local, remote, ["both"]);
  await store.stageResolution("alice", local.draft.version, resolved);
  await assert.rejects(
    store.stageResolution("alice", local.draft.version, resolved),
  );
  const [saved] = await new OfflinePresentations(factory).pending("alice");
  assert.equal(saved.draft.version, resolved.draft.version);
  const next = reconcileDraft(saved, textDeck(["Server", "Newest"], 4));
  assert.deepEqual(
    next.room.items[0].slides.map((s) => s.text),
    ["Server", "Mine", "Newest"],
  );
  assert.equal(next.draft.changes[0].change.revision, 4);
  assert.equal(
    next.room.items[0].slides[1].id,
    resolved.room.items[0].slides[1].id,
  );
});

test("a deleted slide conflicts with an edit, while unrelated removals merge", () => {
  const base = textDeck(["A", "B", "C"]);
  const local = editRoom(
    base,
    undefined,
    base.items[0],
    deckChange(["Mine", "B", "C"]),
  );
  const remote = textDeck(["A", "B", "C"], 2);
  const data = initialFrame(remote.items[0]).document;
  data.slides = data.slides.slice(1);
  remote.items[0].record.data = payload(remote.items[0], data);
  remote.items[0].slides = remote.items[0].slides.slice(1);
  assert.throws(() => reconcileDraft(local, remote), SlideConflict);
  assert.deepEqual(
    reconcileDraft(local, remote, ["server"]).room.items[0].slides.map(
      (s) => s.text,
    ),
    ["B", "C"],
  );
  assert.deepEqual(
    reconcileDraft(local, remote, ["local"]).room.items[0].slides.map(
      (s) => s.text,
    ),
    ["Mine", "B", "C"],
  );
  const other = editRoom(
    base,
    undefined,
    base.items[0],
    deckChange(["A", "New", "C"]),
  );
  assert.deepEqual(
    reconcileDraft(other, remote).room.items[0].slides.map((s) => s.text),
    ["New", "C"],
  );
});

test("reopening a downloaded presentation uses offline ChordPro edits for each scheduled key", async () => {
  const user = "lyrics";
  const storage = new OfflinePresentations(new IDBFactory());
  const part = {
    ...arrangementInput.parse({
      name: "Original",
      musicalKey: "G",
      chart: "[G]Original",
    }),
    id: "arr",
    songId: "song",
    resources: [],
    trashedResources: [],
  };
  const song = {
    ...songInput.parse({ title: "Song" }),
    id: "song",
    arrangements: [part],
  };
  const item = {
    ...room.items[0],
    kind: "song",
    songId: song.id,
    arrangementId: part.id,
    scheduledKey: "A",
    sourceHash: "original",
    record: {
      ...room.items[0].record,
      key: "song:arr",
      data: { sourceHash: "original" },
    },
    style: { ...defaultStyle, fontSize: 54 },
    slides: [{ id: "first", text: "Original", section: "" }],
  };
  const saved = {
    ...room,
    live: {
      ...room.live,
      data: {
        ...emptyOutput,
        blank: false,
        itemId: item.id,
        slideId: "first",
        text: "Original",
      },
    },
    items: [
      item,
      { ...item, id: "repeat", scheduledKey: "C" },
      { ...room.items[0], id: "welcome" },
    ],
  };
  await storage.put(user, plan, saved);
  const edited = await saveLibraryEdit(
    user,
    song,
    part.id,
    { chart: "[G]Updated lyrics\nNew line" },
    true,
  );
  const original = (await storage.get(user, plan.id))!;
  const details = {
    ...plan,
    revision: 1,
    items: saved.items,
  } as unknown as ServiceDetail;
  const updated = await localRoom(user, details, true, original);
  assert.deepEqual(
    updated.items[0].slides.map((s) => s.text),
    ["Updated lyrics\nNew line"],
  );
  assert.equal(updated.items[0].lines[0].chords?.[0].chord, "A");
  assert.equal(updated.items[1].lines[0].chords?.[0].chord, "C");
  assert.equal(updated.items[0].style.fontSize, 54);
  assert.ok(!("breaks" in updated.items[0].style));
  assert.ok(updated.items[0].warnings.includes(chartChangedWarning));
  assert.deepEqual(updated.items[2], original.items[2]);
  assert.match(
    (updated.live.data as typeof emptyOutput).text,
    /Updated lyrics/,
  );
  assert.equal(await withLocalLyrics("another-user", original), original);
  assert.equal(
    (await withLocalLyrics(user, original)).items[0].sourceHash,
    updated.items[0].sourceHash,
  );
  assert.equal(
    (await storage.get(user, plan.id))!.items[0].slides[0].text,
    "Original",
  );
  await discardSong(user, (await pendingSongs(user))[0]);
  assert.equal(await withLocalLyrics(user, original), original);
  await saveLibraryEdit(
    user,
    song,
    part.id,
    { chart: edited.arrangements[0].chart },
    true,
  );
  const result = await storage.edit(user, plan.id, updated.items[0], {
    kind: "slides",
    revision: 1,
    sourceHash: updated.items[0].sourceHash,
    data: { ...updated.items[0].style, fontSize: 64 },
  });
  assert.equal(result.room.items[1].style.fontSize, 64);
  assert.match(result.room.items[0].slides[0].text, /Updated lyrics/);
});

test("only shared video slides get the common start lead", () => {
  const deck = structuredClone(room);
  deck.items[0].slides[0].media = { id: crypto.randomUUID(), kind: "video" };
  const cue = { itemId: "item", slideId: "first" };
  const now = Date.now();
  deck.items[0].audioActions = slideAudioActionsInput.parse({
    timing: { slides: { first: { videoEnd: "black" } } },
  });
  const video = localCue(deck, emptyOutput, cue, undefined, true)!;
  const start = video.timing!.at;
  const black = localCue(deck, video, { blank: true }, undefined, true)!;
  const restored = localCue(deck, black, { blank: false }, undefined, true)!;
  assert.ok(restored.timing!.sharedVideo);
  assert.ok(restored.timing!.at >= now + 300);
  assert.equal(restored.automation?.videoStartedAt, restored.timing!.at);
  assert.equal(restored.blank, false);
  assert.ok(start >= now + 300 && start <= Date.now() + 300);
  assert.ok(localCue(deck, emptyOutput, cue)!.timing!.at <= Date.now());
  assert.ok(
    localCue(deck, emptyOutput, { ...cue, slideId: "next" }, undefined, true)!
      .timing!.at <= Date.now(),
  );
});

test("asset fingerprints survive reopening and are replaced with the cached bytes", async () => {
  const { putAsset, cachedAsset } = await import("../src/slides/assets");
  const { fingerprint, fingerprintChunk } =
    await import("../src/slides/resource-fingerprint");
  const bytes = new Uint8Array(4 * 1024 * 1024 + 17);
  const url = "/api/media/assets/example/content";
  const store = async (version: string) =>
    putAsset(url, new Blob([bytes], { type: "video/mp4" }), version);
  await store("one");
  const original = fingerprint(await cachedAsset(url));
  assert.equal(original, await fingerprintChunk("", bytes.buffer));
  bytes[bytes.length - 1] = 1;
  await store("two");
  const next = fingerprint(await cachedAsset(url));
  assert.notEqual(next, original);
  assert.equal(next, await fingerprintChunk("", bytes.buffer));
});
