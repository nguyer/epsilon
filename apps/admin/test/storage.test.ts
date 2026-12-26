import { indexSong, indexPads, type AudioGroup } from "../src/audio/groups";
import { audioCache } from "../src/audio/range-cache";
import type { Song, Pad } from "@church/music-model";

import assert from "node:assert/strict";
import { test } from "node:test";
import "fake-indexeddb/auto";
import {
  chartRows,
  slideRows,
  audioRows,
  summarize,
  removeLocalItem,
} from "../src/offline/storage";
import {
  offlineServices,
  type SavedPractice,
  type SavedService,
} from "../src/offline/store";
import type { ServicePlan } from "@church/planning-model";

test("shared backgrounds count once, and only unreferenced assets can be removed separately", () => {
  const entries = ["a", "b"].map((id) => ({
    plan: { id, title: id } as ServicePlan,
    bytes: 10,
    urls: new Set(["shared"]),
  }));
  const rows = slideRows(
    { entries, protectedUrls: new Set(["private"]) },
    ["shared", "orphan", "private"].map((url) => ({
      url,
      bytes: 51,
      accessed: 1,
      mime: "video/mp4",
    })),
  );
  assert.deepEqual(
    rows.map((r) => [r.id, r.bytes]),
    [
      ["a", 36],
      ["b", 35],
      ["orphan", 51],
    ],
  );
  assert.deepEqual(summarize(rows, 150).totals, {
    charts: 0,
    slides: 71,
    tracks: 0,
    pads: 0,
    other: 79,
  });
  assert.equal(summarize(rows, 50).total, 122);
});

test("service storage includes both PDF representations and protects unsynced edits", () => {
  const record = {
    service: { id: "a", title: "A" },
    pendingPreferences: { item: 1 },
    pdfs: {},
  } as unknown as SavedService;
  const [base] = chartRows(record);
  assert.ok(base.pending);
  record.pdfs = { one: new ArrayBuffer(6), two: new Blob(["abc"]) };
  assert.equal(chartRows(record)[0].bytes, base.bytes + 9);
});

test("removing a practice chart keeps sibling arrangements and other accounts", async () => {
  for (const user of ["ada", "grace"])
    await offlineServices.putPractice({
      user,
      key: user + ":song",
      song: {
        id: "song",
        title: "Song",
        arrangements: ["a", "b"].map((id) => ({ id, name: id, resources: [] })),
      },
      pdfs: {},
    } as unknown as SavedPractice);
  const records: SavedPractice[] = [];
  await offlineServices.inspect("ada", (r) => records.push(r as SavedPractice));
  assert.equal(records.length, 1);
  await removeLocalItem("ada", chartRows(records[0])[0]);
  assert.deepEqual(
    (await offlineServices.listPractice("ada"))[0].song.arrangements.map(
      (a) => a.id,
    ),
    ["b"],
  );
  assert.equal(
    (await offlineServices.listPractice("grace"))[0].song.arrangements.length,
    2,
  );
});

test("audio totals use local bytes, group versions, and separate pads", () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () =>
        JSON.stringify([{ name: "Cloud", resources: [{ id: "pad" }] }]),
    },
  });
  try {
    const file = {
      user: "ada",
      id: "song",
      key: "key",
      name: "song.wav",
      bytes: 50,
      blocks: 5,
      savedBlocks: 1,
      savedBytes: 10,
    };
    const rows = audioRows(
      [
        file,
        { ...file, key: "v2" },
        { ...file, id: "pad" },
        { ...file, user: "grace" },
      ],
      "ada",
    );
    assert.deepEqual(
      rows.map((r) => [r.kind, r.bytes]),
      [
        ["tracks", 20],
        ["pads", 10],
      ],
    );
  } finally {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("group deletion targets one arrangement and key and keeps standalone tracks separate", async (t) => {
  const groups = new Map<string, AudioGroup>();
  const stem = (id: string, musicalKey = "D") => ({
    kind: "stem",
    id,
    musicalKey,
  });
  indexSong(groups, {
    title: "Hymn",
    arrangements: [
      {
        id: "a",
        name: "Live",
        albumArtVersion: "v1",
        resources: [
          stem("bass"),
          stem("drums"),
          stem("bassE", "E"),
          { ...stem("mix"), kind: "practice", name: "Mix" },
        ],
      },
      { id: "b", name: "Studio", resources: [stem("other")] },
    ],
  } as unknown as Song);
  indexPads(groups, [
    {
      id: "p",
      name: "Cloud",
      resources: [stem("low"), stem("high"), stem("lowE", "E")],
    } as Pad,
  ]);
  const files = [...groups.keys()].map((id) => ({
    user: "ada",
    id,
    key: id,
    name: id,
    bytes: 5,
    blocks: 1,
    savedBlocks: 1,
    savedBytes: 5,
  }));
  const rows = audioRows(files, "ada", groups);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].name, "Hymn");
  assert.deepEqual(rows[0].art, { arrangementId: "a", version: "v1" });
  assert.equal(rows[0].detail, "Live · D");
  assert.equal(rows[0].bytes, 10);
  const clear = t.mock.method(audioCache, "clear", async () => {});
  await removeLocalItem("ada", rows[0]);
  await removeLocalItem("ada", rows[4]);
  assert.deepEqual(
    clear.mock.calls.map((call) => call.arguments[0]),
    [
      [{ id: "bass" }, { id: "drums" }],
      [{ id: "low" }, { id: "high" }],
    ],
  );
  assert.deepEqual(
    audioRows(
      files.map((file) => ({ ...file, group: groups.get(file.id) })),
      "ada",
    ),
    rows,
  );
});
