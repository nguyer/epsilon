import { test } from "node:test";
import assert from "node:assert/strict";
import { readerPage } from "../src/musician/reader-page";
import { layoutChart } from "../src/musician/chord-chart";
test("returning to a song resolves its last page from the measured layout without an intermediate page correction", () => {
  const chart = Array.from({ length: 100 }, (_, i) => `[C]Line ${i}`).join(
    "\n",
  );
  for (const [width, height] of [
    [1008, 807],
    [760, 620],
    [1024, 700],
    [600, 800],
  ]) {
    const initial = layoutChart(chart, 0, 0),
      actual = layoutChart(chart, width, height);
    const requested = -1;
    readerPage(requested, initial.pages.length);
    const returning = readerPage(requested, actual.pages.length);
    const reachedByPaging = readerPage(
      actual.pages.length - 1,
      actual.pages.length,
    );
    assert.equal(returning, reachedByPaging);
    assert.deepEqual(actual.pages[returning], actual.pages[reachedByPaging]);
    assert.equal(
      requested,
      -1,
      "Measuring must not replace the symbolic last-page request with an assumed page number",
    );
  }
});
test("bookmarked and manually selected pages clamp immediately to the available layout", () => {
  assert.equal(readerPage(8, 4), 3);
  assert.equal(readerPage(2, 4), 2);
  assert.equal(readerPage(-1, 0), 0);
  assert.equal(readerPage(0, 0), 0);
});
