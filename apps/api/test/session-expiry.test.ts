import { test } from "node:test";
import assert from "node:assert/strict";
import {
  watchSessionExpiry,
  maxSessionTimerDelay,
} from "../src/session-expiry";
const day = 24 * 3600000;
function fakeClock() {
  let now = 0,
    id = 0;
  const timers = new Map<number, { callback: () => void; delay: number }>();
  return {
    timers,
    now: () => now,
    schedule(callback: () => void, delay: number) {
      assert.ok(delay >= 1 && delay <= maxSessionTimerDelay);
      const key = ++id;
      timers.set(key, { callback, delay });
      return () => {
        timers.delete(key);
      };
    },
    async advance() {
      assert.equal(timers.size, 1);
      const [key, timer] = [...timers.entries()][0];
      timers.delete(key);
      now += timer.delay;
      timer.callback();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}
test("30-day sessions use safe timer chunks without immediate expiry or periodic database reads", async () => {
  const clock = fakeClock();
  let expired = 0,
    checks = 0;
  const cancel = watchSessionExpiry(
    new Date(30 * day),
    async () => {
      checks++;
      throw new Error("Session expired");
    },
    () => {
      expired++;
    },
    clock,
  );
  assert.equal([...clock.timers.values()][0].delay, maxSessionTimerDelay);
  await clock.advance();
  assert.equal(expired, 0);
  assert.equal(checks, 0);
  assert.equal(
    [...clock.timers.values()][0].delay,
    30 * day - maxSessionTimerDelay,
  );
  await clock.advance();
  assert.equal(expired, 1);
  assert.equal(checks, 1);
  assert.equal(clock.timers.size, 0);
  cancel();
});
test("deadline revalidation respects session extensions and cancellation prevents later expiry", async () => {
  const clock = fakeClock();
  let expired = 0,
    checks = 0;
  const cancel = watchSessionExpiry(
    new Date(day),
    async () => {
      checks++;
      return new Date(31 * day);
    },
    () => {
      expired++;
    },
    clock,
  );
  await clock.advance();
  assert.equal(checks, 1);
  assert.equal(expired, 0);
  assert.equal([...clock.timers.values()][0].delay, maxSessionTimerDelay);
  cancel();
  assert.equal(clock.timers.size, 0);
  assert.equal(expired, 0);
});
test("ordinary sessions still expire and closing during revalidation cannot schedule another timer", async () => {
  const clock = fakeClock();
  let expired = 0;
  watchSessionExpiry(
    new Date(8 * 3600000),
    async () => new Date(8 * 3600000),
    () => {
      expired++;
    },
    clock,
  );
  await clock.advance();
  assert.equal(expired, 1);
  assert.equal(clock.timers.size, 0);
  let resolve!: (date: Date) => void;
  const pending = new Promise<Date>((done) => {
    resolve = done;
  });
  const cancel = watchSessionExpiry(
    new Date(clock.now() + 1),
    () => pending,
    () => {
      expired++;
    },
    clock,
  );
  await clock.advance();
  cancel();
  resolve(new Date(clock.now() + 30 * day));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(clock.timers.size, 0);
  assert.equal(expired, 1);
});
