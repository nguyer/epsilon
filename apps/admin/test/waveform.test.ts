import assert from "node:assert/strict";
import { test } from "node:test";
import { mixPeaks } from "../src/audio/waveform";

test("mix previews combine audible parts on an absolute clock", () => {
  const peaks = { a: Uint8Array.of(255, 0, 255), b: Uint8Array.of(255, 255) };
  assert.deepEqual([...mixPeaks(peaks, { a: 0, b: 1 }, 4)], [1, 1, 0, 0]);
  assert.deepEqual([...mixPeaks(peaks, { a: 1, b: 0 }, 4)], [1, 0, 1, 0]);
  assert.deepEqual([...mixPeaks(peaks, { a: 0, b: 0 }, 4)], [0, 0, 0, 0]);
  const mix = mixPeaks(peaks, { a: 0.3, b: 0.4 }, 3);
  assert.equal(mix[0], 0.5);
  assert.ok(Math.abs(mix[2] - 0.3) < 1e-6);
});
