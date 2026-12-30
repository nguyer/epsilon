const { test } = require("node:test");
const assert = require("node:assert/strict");
const { startupTiming } = require("./video-timing.cjs");
test("stable startup measurements adjust only subsequent shared starts of the same kind", () => {
  const start = startupTiming();
  const current = start(false, true),
    muted = start(true, true);
  for (const at of [300, 600, 900, 1200])
    current.observe(at - 20, at, current.lead);
  assert.equal(current.lead, 52);
  assert.equal(start(false, true).lead, 60);
  assert.equal(start(true, true).lead, muted.lead);
  assert.equal(start(false, false).lead, 0);
});
test("late commands, stalls and inconsistent readings do not teach startup latency", () => {
  const start = startupTiming();
  for (const offsets of [
    [0, 30, 30],
    [-200, -200, -200],
    [-10, -10],
  ]) {
    const current = start(true, true);
    current.observe(250, 300, -15);
    offsets.forEach((x, i) =>
      current.observe(300 * (i + 1) + x, 300 * (i + 1), current.lead),
    );
    current.observe(2950, 3000, current.lead);
    assert.equal(start(true, true).lead, 38);
  }
});
