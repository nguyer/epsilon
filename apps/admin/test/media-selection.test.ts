import { test } from "node:test";
import assert from "node:assert/strict";
import {
  marqueeSelection,
  selectMedia,
  validMediaDestination,
} from "../src/media-selection";
import { readMediaDrop } from "../src/media-drop-upload";
test("selection supports replacement, independent toggles and anchored ranges", () => {
  const keys = ["a", "b", "c", "d"];
  let selected = selectMedia(keys, new Set(["a"]), "c", "a", false, true);
  assert.deepEqual([...selected], ["a", "c"]);
  selected = selectMedia(keys, selected, "c", "a", false, true);
  assert.deepEqual([...selected], ["a"]);
  assert.deepEqual(
    [...selectMedia(keys, selected, "d", "b", true, false)],
    ["b", "c", "d"],
  );
  assert.deepEqual(
    [...selectMedia(keys, selected, "d", "b", true, true)],
    ["a", "b", "c", "d"],
  );
  assert.deepEqual(
    [...selectMedia(keys, selected, "c", "a", false, false)],
    ["c"],
  );
});
test("group drops exclude selected folders and their descendants", () => {
  const folders = [
    { id: "a", parentId: null },
    { id: "b", parentId: "a" },
    { id: "c", parentId: "b" },
    { id: "d", parentId: null },
  ];
  const items = [
    { id: "a", kind: "folder", name: "a" },
    { id: "file", kind: "media", name: "file" },
  ];
  assert.equal(validMediaDestination(items, "a", folders), false);
  assert.equal(validMediaDestination(items, "c", folders), false);
  assert.equal(validMediaDestination(items, "d", folders), true);
  assert.equal(validMediaDestination(items, null, folders), true);
});
test("external directory drops preserve nested and empty folders and read every directory batch", async () => {
  const file = (name: string) => ({
    name,
    isFile: true,
    isDirectory: false,
    file: (done: (f: File) => void) => done(new File(["image"], name)),
  });
  const directory = (name: string, batches: any[][]) => ({
    name,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      let n = 0;
      return {
        readEntries: (done: (entries: any[]) => void) =>
          done(batches[n++] ?? []),
      };
    },
  });
  const entry = directory("Service", [
    [file("one.png")],
    [directory("Empty", [[]]), directory("Nested", [[file("two.png")]])],
    [],
  ]);
  const data = { items: [{ webkitGetAsEntry: () => entry }], files: [] };
  const pending = readMediaDrop(data as unknown as DataTransfer);
  data.items = [];
  const result = await pending;
  assert.deepEqual(result.folders, [
    ["Service"],
    ["Service", "Empty"],
    ["Service", "Nested"],
  ]);
  assert.deepEqual(
    result.files.map(({ file, path }) => [file.name, path]),
    [
      ["one.png", ["Service"]],
      ["two.png", ["Service", "Nested"]],
    ],
  );
});

test("marquee selects overlapping tiles in display order and retains prior picks across folders only in additive mode", () => {
  const cards = ["a", "b", "c"].map((id, i) => ({
    id,
    left: i * 100,
    right: i * 100 + 90,
    top: 0,
    bottom: 80,
  }));
  const box = { left: 85, right: 110, top: 50, bottom: 120 };
  assert.deepEqual(marqueeSelection(cards, box, new Set(), "media"), [
    "a",
    "b",
  ]);
  assert.deepEqual(
    marqueeSelection(cards, box, new Set(["other-folder", "b"]), "media"),
    ["other-folder", "b", "a"],
  );
  assert.deepEqual(marqueeSelection(cards, box, new Set(["c"]), "slides"), [
    "a",
    "b",
    "c",
  ]);
  assert.deepEqual(
    marqueeSelection(cards, { ...box, top: 90 }, new Set(), "media"),
    [],
  );
});
