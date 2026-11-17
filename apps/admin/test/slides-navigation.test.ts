import { test } from "node:test";
import assert from "node:assert/strict";
import {
  moveSlide,
  arrowDirection,
  type Cursor,
} from "../src/slides/navigation";
const items = [
  { id: "opening", slides: [{ id: "a" }, { id: "b" }] },
  { id: "song", slides: [{ id: "c" }, { id: "d" }] },
  { id: "prayer", slides: [] },
  { id: "ending", slides: [{ id: "e" }] },
];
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
