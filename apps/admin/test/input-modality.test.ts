import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isPenHover,
  trackInputModality,
  type InputModality,
} from "../src/input-modality";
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

test("only actual non-contact pen movement restores shared hover styling", () => {
  const target = new EventTarget();
  const values: InputModality[] = [];
  const stop = trackInputModality(target, (value) => values.push(value));
  const pen = (type: string, buttons: number, pressure: number) =>
    Object.assign(new Event(type), { pointerType: "pen", buttons, pressure });
  try {
    assert.equal(isPenHover(pen("pointerenter", 0, 0)), false);
    target.dispatchEvent(pen("pointerdown", 1, 0.2));
    target.dispatchEvent(pen("pointermove", 1, 0));
    target.dispatchEvent(pen("pointermove", 0, 0.2));
    assert.equal(values.at(-1), "touch");
    target.dispatchEvent(pen("pointerup", 0, 0));
    target.dispatchEvent(pen("pointermove", 0, 0.05));
    assert.equal(values.at(-1), "pointer");
    target.dispatchEvent(new Event("touchstart"));
    assert.equal(values.at(-1), "touch");
  } finally {
    stop();
  }
});

test("lifting a hovering pen or canceling its pointer restores touch styling", () => {
  const target = new EventTarget(),
    values: InputModality[] = [];
  const stop = trackInputModality(target, (value) => values.push(value));
  const pen = (type: string, relatedTarget?: EventTarget) =>
    target.dispatchEvent(
      Object.assign(new Event(type), {
        pointerType: "pen",
        pointerId: 7,
        buttons: 0,
        pressure: 0,
        relatedTarget,
      }),
    );
  try {
    pen("pointermove");
    pen("pointerout", new EventTarget());
    assert.equal(values.at(-1), "pointer");
    pen("pointerout");
    assert.equal(values.at(-1), "touch");
    pen("pointerover");
    assert.equal(values.at(-1), "touch");
    pen("pointermove");
    assert.equal(values.at(-1), "pointer");
    pen("pointercancel");
    assert.equal(values.at(-1), "touch");
  } finally {
    stop();
  }
});

test("Android-style mouse hover works after touch without accepting tap-generated mouse events", () => {
  const target = new EventTarget(),
    values: InputModality[] = [];
  const stop = trackInputModality(target, (value) => values.push(value));
  function mouseMove(firesTouchEvents: boolean) {
    target.dispatchEvent(
      Object.assign(new Event("mousemove"), {
        buttons: 0,
        sourceCapabilities: { firesTouchEvents },
      }),
    );
  }
  try {
    target.dispatchEvent(new Event("touchstart"));
    mouseMove(true);
    assert.equal(values.at(-1), "touch");
    mouseMove(false);
    assert.equal(values.at(-1), "pointer");
    target.dispatchEvent(new Event("mouseout"));
    assert.equal(values.at(-1), "touch");
  } finally {
    stop();
  }
});
