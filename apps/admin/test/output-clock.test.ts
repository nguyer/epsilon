import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeClock, outputDelay } from "../src/audio/output-clock";
test("speaker time accounts for timestamp age and falls back to device latency", () => {
  const ctx = {
    currentTime: 5,
    getOutputTimestamp: () => ({ contextTime: 4.9, performanceTime: 960 }),
    baseLatency: 0.01,
    outputLatency: 0.03,
  } as AudioContext;
  assert.ok(Math.abs(outputDelay(ctx, 1000) - 0.06) < 1e-6);
  assert.equal(outputDelay(ctx, 1600), 0.04);
});
test("native playhead moves between reports and never passes queued audio", () => {
  const c = new NativeClock(48000);
  c.poll(2400, 50);
  assert.equal(c.estimate(80, 48000), 0.08);
  assert.equal(c.estimate(110, 4800), 0.1);
  assert.equal(c.packet(0, 0, 9600, 48000).step, 1);
});
for (const initialGap of [-0.06, 0.09])
  test("native drift converges with buffered PCM " + initialGap, () => {
    const rate = 48000,
      clock = new NativeClock(rate);
    let played = 0,
      written = 86400,
      source = written;
    for (let i = 0; i < 160; i++) {
      clock.poll(played, i * 200);
      const gap = initialGap + played / rate - clock.estimate(i * 200, written);
      clock.steer(gap, i * 200, written);
      const p = clock.packet(written, source, 9600, 1e9);
      assert.ok(Math.abs(p.step - 1) <= 0.0061);
      source += p.advance;
      written += p.frames;
      played += 9600;
    }
    assert.ok(
      Math.abs(initialGap + played / rate - clock.sourceAt(played) / rate) <
        0.015,
    );
  });

test("discard inconsistent device timestamps even if recently sampled", () => {
  const ctx = {
    currentTime: 5,
    getOutputTimestamp: () => ({ contextTime: 4.3, performanceTime: 1000 }),
    baseLatency: 0.02,
    outputLatency: 0.052,
  } as AudioContext;
  assert.ok(Math.abs(outputDelay(ctx, 1000) - 0.072) < 1e-6);
});
