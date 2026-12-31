import { test } from "node:test";
import assert from "node:assert/strict";
import { nextLyricLine } from "../src/slides/next-lyric";

test("the next lyric follows individual markers through playback, repeats and backwards seeks", () => {
  const markers = [0, 1, 2, 1, 2].map((line, i) => ({
    line,
    ms: 1000 * (i + 1),
  }));
  assert.deepEqual(
    [0, 1000, 2300, 3000, 4050, 5200, 1500, 0].map((t) =>
      nextLyricLine(markers, t),
    ),
    [0, 1, 2, 1, 2, 3, 1, 0],
  );
});
test("recording can start from scratch or continue after the last rounded marker", () => {
  assert.equal(nextLyricLine([], 1234), 0);
  assert.equal(nextLyricLine([{ ms: 1234, line: 3 }], 1233.9), 4);
});
