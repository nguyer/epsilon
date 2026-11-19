import { test } from "node:test";
import assert from "node:assert/strict";
import { completesPageSwipe } from "../src/musician/page-gesture";
test("page turns accept deliberate drags and forward flicks, but reject taps, reversed flicks and unavailable pages", () => {
  assert.equal(completesPageSwipe(-30, 0, 800, true), false);
  assert.equal(completesPageSwipe(-150, 0, 800, true), true);
  assert.equal(completesPageSwipe(-40, -0.8, 800, true), true);
  assert.equal(completesPageSwipe(-40, 0.8, 800, true), false);
  assert.equal(completesPageSwipe(-5, -2, 800, true), false);
  assert.equal(completesPageSwipe(300, 2, 800, false), false);
  assert.equal(completesPageSwipe(75, 0, 320, true), true);
});
