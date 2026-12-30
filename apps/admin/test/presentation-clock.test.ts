import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PresentationClock,
  elapsedTransition,
  localTimeline,
  backgroundCorrection,
  latePosition,
} from "../src/slides/presentation-clock";
import { emptyOutput } from "../src/slides/offline-presentation";
import { confidenceOutput, countdownText } from "@church/slides-model";

test("peer clock uses round trip midpoints, rejects delayed samples and tracks clock changes", () => {
  const clock = new PresentationClock();
  assert.equal(clock.sample(41000, 1005, 41010), true);
  assert.equal(clock.offset, 40000);
  assert.equal(clock.sample(42000, 2001, 42900), false);
  assert.equal(clock.sample(50000, 10001, 49000), false);
  assert.equal(clock.sample(52000, 12000, 56000), false);
  assert.equal(clock.sample(52000, 12003, 52004), false);
  assert.equal(clock.offset, 40000);
  clock.sample(70000, 80006, 70012);
  clock.sample(71000, 81008, 71016);
  assert.equal(clock.offset, -10000);
});

test("countdown, confidence, automation and video anchors survive successive clock translations", () => {
  const original = {
    ...emptyOutput,
    blank: false,
    timing: { id: 1234, at: 2000, backgrounds: { intro: 1000 } },
    countdownAt: 12000,
    automation: { at: 12000, videoStartedAt: 2000 },
    confidence: {
      lines: [],
      nextLine: "",
      itemStartedAt: new Date(1000).toISOString(),
    },
  };
  const next = localTimeline(original, 37000);
  assert.equal(countdownText(next.countdownAt!, 42000), "00:07");
  assert.equal(confidenceOutput(next).countdownAt, 49000);
  assert.equal(next.automation?.at, 49000);
  assert.equal(next.automation?.videoStartedAt, 39000);
  assert.equal(next.timing?.id, 1234);
  assert.equal(next.timing?.backgrounds.intro, 38000);
  assert.equal(next.confidence?.itemStartedAt, new Date(38000).toISOString());
  assert.equal(elapsedTransition(next.timing?.at, 39250), 250);
  assert.equal(elapsedTransition(next.timing?.at, 38990), 0);
  assert.deepEqual(localTimeline(next, -37000), original);
  assert.equal(original.countdownAt, 12000);
});

test("background loops wrap and a late join preserves the final video frame", () => {
  assert.equal(backgroundCorrection(26, 10, 0)?.seek, 6);
  assert.deepEqual(backgroundCorrection(10.01, 10, 9.99), { rate: 1 });
  assert.equal(latePosition(26, 10), 9.96);
  assert.equal(latePosition(1, NaN), undefined);
  assert.equal(latePosition(0.3, 10), undefined);
});
