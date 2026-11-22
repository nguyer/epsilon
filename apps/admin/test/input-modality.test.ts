import { test } from "node:test";
import assert from "node:assert/strict";
import { trackInputModality, type InputModality } from "../src/input-modality";
test("touch controls return to normal styling while keyboard navigation retains visible focus", () => {
  const target = new EventTarget(),
    values: InputModality[] = [];
  const stop = trackInputModality(target, (value) => values.push(value));
  const pointer = (pointerType: string) =>
    target.dispatchEvent(
      Object.assign(new Event("pointerdown"), { pointerType }),
    );
  const key = (key: string) =>
    target.dispatchEvent(Object.assign(new Event("keydown"), { key }));
  pointer("touch");
  key("Shift");
  assert.deepEqual(values, ["pointer", "touch"]);
  key("Tab");
  assert.equal(values.at(-1), "keyboard");
  pointer("pen");
  assert.equal(values.at(-1), "touch");
  pointer("mouse");
  assert.equal(values.at(-1), "pointer");
  key("Enter");
  assert.equal(values.at(-1), "keyboard");
  stop();
  pointer("touch");
  key("Tab");
  assert.equal(values.at(-1), "keyboard");
});

test("touch fallback suppresses sticky hover and a real mouse move restores hover without a click", () => {
  const target = new EventTarget(),
    values: InputModality[] = [];
  const stop = trackInputModality(target, (value) => values.push(value));
  target.dispatchEvent(new Event("touchstart"));
  assert.equal(values.at(-1), "touch");
  target.dispatchEvent(
    Object.assign(new Event("pointermove"), { pointerType: "touch" }),
  );
  assert.equal(values.at(-1), "touch");
  target.dispatchEvent(
    Object.assign(new Event("pointermove"), { pointerType: "mouse" }),
  );
  assert.equal(values.at(-1), "pointer");
  stop();
  target.dispatchEvent(new Event("touchstart"));
  assert.equal(values.at(-1), "pointer");
});
