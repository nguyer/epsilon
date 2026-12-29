import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultStyle, type Room, type DeckItem } from "@church/slides-model";
import { checkPlan, checkedChange } from "../src/slides/remote-editor";
import { SlideConflict, snapshot } from "../src/slides/slide-drafts";

const item: DeckItem = {
  id: "intro",
  title: "Welcome",
  kind: "other",
  record: {
    key: "intro",
    data: null,
    revision: 0,
    updatedAt: "",
    updatedBy: "",
  },
  style: defaultStyle,
  lines: [],
  warnings: [],
  slides: [],
  sourceHash: "",
  arrangementId: null,
};
test("remote saves reject changed offline content even at the same revision", () => {
  const change = snapshot(item, "slides");
  const after = {
    ...item,
    record: {
      ...item.record,
      data: {
        style: defaultStyle,
        slides: [{ id: crypto.randomUUID(), text: "Edited on host" }],
      },
    },
  };
  assert.throws(() => checkedChange(item, after, change), SlideConflict);
  const actions = snapshot(item, "audio-actions");
  assert.deepEqual(checkedChange(item, after, actions), actions);
});
test("remote slide edits are bound to the original item, source, and theme", () => {
  const change = snapshot(item, "slides");
  assert.deepEqual(checkedChange(item, item, change), change);
  for (const patch of [
    { id: "other" },
    { themeStamp: "new" },
    { sourceHash: "new" },
    { record: { ...item.record, revision: 1 } },
  ]) {
    assert.throws(
      () => checkedChange(item, { ...item, ...patch }, change),
      SlideConflict,
    );
  }
  assert.throws(() =>
    checkedChange(item, item, {
      kind: "slides",
      data: { slides: [{}] },
      revision: 0,
      sourceHash: "",
    }),
  );
});

test("remote order changes must match the service revision and include every item exactly once", () => {
  const room: Room = {
    service: { id: "svc", title: "Test", revision: 4, archivedAt: null },
    items: [item, { ...item, id: "two" }],
    live: item.record,
    peers: [],
  };
  const change = { revision: 4, itemIds: ["two", item.id] };
  checkPlan(room, change);
  for (const itemIds of [["two"], ["two", "two"], ["two", "other"]]) {
    assert.throws(() => checkPlan(room, { ...change, itemIds }), SlideConflict);
  }
  assert.throws(
    () => checkPlan(room, { ...change, revision: 3 }),
    SlideConflict,
  );
  assert.throws(
    () =>
      checkPlan(
        { ...room, service: { ...room.service, archivedAt: "archived" } },
        change,
      ),
    SlideConflict,
  );
});

test("remote service item menus can only target current items at the shared revision", () => {
  const room: Room = {
    service: { id: "svc", title: "Test", revision: 4, archivedAt: null },
    items: [item],
    live: item.record,
    peers: [],
  };
  const edit = {
    action: "edit" as const,
    item: {
      kind: "other" as const,
      title: "Welcome",
      notes: "",
      durationMinutes: 2,
      arrangementId: null,
    },
  };
  for (const command of [
    edit,
    { action: "read" as const },
    { action: "duplicate" as const },
    { action: "delete" as const },
  ]) {
    const change = { ...command, itemId: item.id, revision: 4 };
    checkPlan(room, change);
    assert.throws(
      () => checkPlan(room, { ...change, itemId: "other-service" }),
      SlideConflict,
    );
    assert.throws(
      () => checkPlan(room, { ...change, revision: 3 }),
      SlideConflict,
    );
  }
  const full = {
    ...room,
    items: Array.from({ length: 200 }, (_, i) => ({ ...item, id: String(i) })),
  };
  const target = { itemId: "0", revision: 4 };
  checkPlan(full, { ...target, ...edit });
  checkPlan(full, { ...target, action: "delete" });
  assert.throws(
    () => checkPlan(full, { ...target, action: "duplicate" }),
    SlideConflict,
  );
});
