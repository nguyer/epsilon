import { test } from "node:test";
import assert from "node:assert/strict";
import {
  liveCursor,
  moveSlide,
  arrowDirection,
  presentationKey,
  loopKeys,
  type PresentationKey,
  type Cursor,
} from "../src/slides/navigation";
const items = [
  { id: "opening", slides: [{ id: "a" }, { id: "b" }] },
  { id: "song", slides: [{ id: "c" }, { id: "d" }] },
  { id: "prayer", slides: [] },
  { id: "ending", slides: [{ id: "e" }] },
];
test("both directions navigate from live without changing the editing selection", () => {
  const deck = [
    {
      id: "song",
      slides: ["one", "two", "three", "four"].map((id) => ({ id })),
    },
  ];
  const editing: Cursor = { itemId: "song", slideId: "four", armed: null };
  const live = { itemId: "song", slideId: "two" };
  for (const selection of [editing, { ...editing, itemId: "other" }]) {
    const cursor = liveCursor(deck, live, selection);
    assert.equal(moveSlide(deck, cursor, 1)?.slideId, "three");
    assert.equal(moveSlide(deck, cursor, -1)?.slideId, "one");
    assert.equal(selection.slideId, "four");
  }
});
test("live navigation starts on the first slide and retains deliberate boundary cues", () => {
  const opening = { itemId: "opening", slideId: "b", armed: null };
  const start = liveCursor(items, { itemId: null, slideId: null }, opening);
  assert.equal(moveSlide(items, start, 1)?.slideId, "a");
  const cue = moveSlide(items, opening, 1)!;
  const next = moveSlide(items, liveCursor(items, opening, cue), 1);
  assert.equal(next?.show, true);
  assert.equal(next?.slideId, "c");
  assert.deepEqual(
    liveCursor(items, opening, { ...cue, slideId: "removed" }),
    opening,
  );
});
test("arrows show adjacent slides, but crossing items cues before going live", () => {
  let cursor: Cursor = { itemId: "opening", slideId: "a", armed: null };
  let next = moveSlide(items, cursor, 1)!;
  assert.deepEqual(next, {
    itemId: "opening",
    slideId: "b",
    armed: null,
    show: true,
  });
  next = moveSlide(items, next, 1)!;
  assert.deepEqual(next, {
    itemId: "song",
    slideId: "c",
    armed: 1,
    show: false,
  });
  next = moveSlide(items, next, 1)!;
  assert.deepEqual(next, {
    itemId: "song",
    slideId: "c",
    armed: null,
    show: true,
  });
  next = moveSlide(items, next, 1)!;
  assert.equal(next.slideId, "d");
  assert.equal(next.show, true);
  next = moveSlide(items, next, -1)!;
  assert.equal(next.slideId, "c");
  assert.equal(next.show, true);
  next = moveSlide(items, next, -1)!;
  assert.deepEqual(next, {
    itemId: "opening",
    slideId: "b",
    armed: -1,
    show: false,
  });
  next = moveSlide(items, next, -1)!;
  assert.deepEqual(next, {
    itemId: "opening",
    slideId: "b",
    armed: null,
    show: true,
  });
});
test("changing direction at a cued boundary goes back instead of showing the wrong item", () => {
  const next = moveSlide(
    items,
    { itemId: "song", slideId: "c", armed: 1 },
    -1,
  )!;
  assert.deepEqual(next, {
    itemId: "opening",
    slideId: "b",
    armed: -1,
    show: false,
  });
});
test("empty dividers and service ends never trigger a live command", () => {
  let next = moveSlide(
    items,
    { itemId: "song", slideId: "d", armed: null },
    1,
  )!;
  assert.deepEqual(next, {
    itemId: "prayer",
    slideId: null,
    armed: 1,
    show: false,
  });
  next = moveSlide(items, next, 1)!;
  assert.deepEqual(next, {
    itemId: "ending",
    slideId: "e",
    armed: 1,
    show: false,
  });
  next = moveSlide(items, next, 1)!;
  assert.equal(next.show, true);
  assert.equal(next.slideId, "e");
  assert.equal(moveSlide(items, next, 1), null);
  assert.equal(
    moveSlide(items, { itemId: "opening", slideId: "a", armed: null }, -1),
    null,
  );
  assert.equal(
    moveSlide([], { itemId: "removed", slideId: "a", armed: 1 }, 1),
    null,
  );
});
test("keyboard navigation ignores typing, editing, held keys and shortcuts", () => {
  const event = {
    key: "ArrowRight",
    repeat: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
  };
  assert.equal(arrowDirection(event, false, false), 1);
  assert.equal(
    arrowDirection({ ...event, key: "ArrowLeft" }, false, false),
    -1,
  );
  assert.equal(arrowDirection(event, true, false), null);
  assert.equal(arrowDirection(event, false, true), null);
  for (const field of [
    "repeat",
    "altKey",
    "ctrlKey",
    "metaKey",
    "shiftKey",
    "defaultPrevented",
  ] as const)
    assert.equal(
      arrowDirection({ ...event, [field]: true }, false, false),
      null,
    );
  assert.equal(arrowDirection({ ...event, key: "Enter" }, false, false), null);
});

test("loop shortcuts distinguish paired and single right arrows", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const actions: PresentationKey[] = [];
  const keys = loopKeys((action) => actions.push(action));
  keys.handle(1, false);
  keys.handle(1, true);
  t.mock.timers.tick(200);
  keys.handle(1, true);
  t.mock.timers.tick(350);
  assert.deepEqual(actions, [1, "exit-loop"]);
  keys.handle(1, true);
  t.mock.timers.tick(350);
  assert.deepEqual(actions, [1, "exit-loop", 1]);
  keys.handle(1, true);
  keys.handle("black", true);
  t.mock.timers.tick(350);
  assert.deepEqual(actions, [1, "exit-loop", 1, "black"]);
  const event = {
    key: "Enter",
    repeat: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    defaultPrevented: false,
  };
  assert.equal(presentationKey(event, false, false), "exit-loop");
  assert.equal(
    presentationKey({ ...event, key: "Escape" }, false, false),
    "black",
  );
  assert.equal(presentationKey(event, true, false), null);
});
