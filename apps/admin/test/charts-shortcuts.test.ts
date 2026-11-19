import { test } from "node:test";
import assert from "node:assert/strict";
import { chartsShortcut } from "../src/musician/shortcuts";
test("Charts arrows turn pages and Space toggles playback without stealing typing or control keys", () => {
  const event = { key: "ArrowLeft", target: null };
  assert.equal(chartsShortcut(event), "previous");
  assert.equal(chartsShortcut({ ...event, key: "ArrowRight" }), "next");
  assert.equal(chartsShortcut({ ...event, key: " " }), "play-pause");
  for (const flag of [
    "repeat",
    "defaultPrevented",
    "ctrlKey",
    "metaKey",
    "altKey",
    "shiftKey",
  ])
    assert.equal(chartsShortcut({ ...event, [flag]: true }), null);
  const target = { closest: () => ({}) } as unknown as EventTarget;
  for (const key of [" ", "ArrowLeft", "ArrowRight"])
    assert.equal(chartsShortcut({ ...event, key, target }), null);
  assert.equal(
    chartsShortcut({
      ...event,
      target: { isContentEditable: true } as unknown as EventTarget,
    }),
    null,
  );
});

test("focused playback buttons retain native Space activation while arrows still turn pages", () => {
  const target = {
    closest: (selector: string) =>
      selector === "button,a,[role=button]" ? {} : null,
  } as unknown as EventTarget;
  assert.equal(chartsShortcut({ key: " ", target }), null);
  assert.equal(chartsShortcut({ key: "ArrowRight", target }), "next");
});
