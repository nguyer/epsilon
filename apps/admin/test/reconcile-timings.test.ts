import { test } from "node:test";
import assert from "node:assert/strict";
import {
  reconcileTimings,
  withReconciledTimings,
  lyricLines,
  lyricSlides,
  defaultStyle,
  type Room,
} from "@church/slides-model";
import { lyricCues } from "../src/slides/track-cues";
function apply(before: string[], after: string[]) {
  const lines = (words: string[]) =>
    words.map((text) => ({ text, section: "Verse" }));
  const markers = before.map((text, line) => ({ text, line, ms: line * 1250 }));
  const result = reconcileTimings(lines(before), lines(after))(markers);
  assert.deepEqual(
    result.map((m) => m.ms),
    markers.map((m) => m.ms),
  );
  return result;
}
test("wording edits preserve timestamps including repeated lines and punctuation", () => {
  const result = apply(
    ["Santo", "Santo", "Señor"],
    ["Santo", "Muy santo", "Señor"],
  );
  assert.deepEqual(
    result.map((m) => m.line),
    [0, 1, 2],
  );
  assert.equal(result[1].text, "Muy santo");
  assert.equal(
    apply(["¡Cuán grande es Él!"], ["Cuán grande es él"])[0].line,
    0,
  );
  assert.equal(apply(["Amazing grace"], ["Amazing grace indeed"])[0].line, 0);
});
test("insertions and rearranged verses preserve distinct matches and uniquely corrected lines", () => {
  const result = apply(
    ["First verse", "How sweet the sound", "Last verse"],
    ["Last verse", "New line", "First verse", "How sweet that sound"],
  );
  assert.deepEqual(
    result.map((m) => m.line),
    [2, 3, 0],
  );
  assert.equal(result[1].text, "How sweet that sound");
});
test("deleted or indistinguishable repeats retain original text for review", () => {
  const result = apply(
    ["Start", "Echo", "Echo", "Gone", "End"],
    ["Start", "Echo", "End"],
  );
  assert.deepEqual(
    result.map((m) => m.line),
    [0, -1, -1, -1, 2],
  );
  assert.equal(result[3].text, "Gone");
  assert.equal(apply(["A different text"], ["Brand new song"])[0].line, -1);
});
test("local edits reconcile repeated cues without mutating the offline room", () => {
  const before = lyricLines("One\nTwo").lines;
  const lines = lyricLines("Intro\nOne\nTwo").lines;
  const markers = [0, 1, 0].map((line, n) => ({
    line,
    text: before[line].text,
    ms: n * 1000,
  }));
  const room = {
    items: [{ arrangementId: "a", lines: before }],
    trackTimings: [{ arrangementId: "a", markers }],
  } as Room;
  const updated = withReconciledTimings(room, [{ ...room.items[0], lines }]);
  const mapped = updated.trackTimings![0].markers;
  assert.deepEqual(
    mapped.map((m) => m.line),
    [1, 2, 1],
  );
  assert.deepEqual(
    markers.map((m) => m.line),
    [0, 1, 0],
  );
  assert.deepEqual(
    lyricCues(
      lines,
      lyricSlides(lines, { ...defaultStyle, linesPerSlide: 1 }),
      mapped,
    ),
    [
      { ms: 0, slideId: "lyrics:1" },
      { ms: 1000, slideId: "lyrics:2" },
      { ms: 2000, slideId: "lyrics:1" },
    ],
  );
});
