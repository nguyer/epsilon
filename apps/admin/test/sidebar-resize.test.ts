import { test } from "node:test";
import assert from "node:assert/strict";
import { SidebarResizePolicy } from "../src/sidebar-resize";
test("ordinary breakpoint resizing opens wide sidebars and closes narrow ones", () => {
  const policy = new SidebarResizePolicy(0);
  assert.equal(policy.resized(true, 0, 2000), false);
  assert.equal(policy.resized(false, 0, 3000), true);
});
test("rotation preserves visibility regardless of event ordering, then permits later resizing", () => {
  const policy = new SidebarResizePolicy(0);
  assert.equal(policy.resized(false, 90, 2000), null);
  policy.rotated(90, 2050);
  assert.equal(policy.resized(false, 90, 2300), null);
  policy.rotated(0, 4000);
  assert.equal(policy.resized(true, 0, 4250), null);
  assert.equal(policy.resized(false, 0, 6000), true);
});
test("desktop browsers without orientation information still follow breakpoint resizing", () => {
  const policy = new SidebarResizePolicy(undefined);
  assert.equal(policy.resized(false, undefined, 2000), true);
  assert.equal(policy.resized(true, undefined, 3000), false);
});
