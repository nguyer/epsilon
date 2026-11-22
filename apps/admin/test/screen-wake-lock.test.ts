import { test } from "node:test";
import assert from "node:assert/strict";
import {
  holdScreenAwake,
  readKeepAwake,
  type WakeState,
} from "../src/screen-wake-lock";
class Lock extends EventTarget {
  released = false;
  async release() {
    this.released = true;
    this.dispatchEvent(new Event("release"));
  }
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
test("wake lock resumes after visibility changes and releases on cleanup", async () => {
  let visible = true,
    resume = () => {},
    unsubscribed = false;
  const locks: Lock[] = [],
    states: WakeState[] = [];
  const stop = holdScreenAwake(
    {
      visible: () => visible,
      request: async () => {
        const lock = new Lock();
        locks.push(lock);
        return lock;
      },
      subscribe: (callback) => {
        resume = callback;
        return () => {
          unsubscribed = true;
        };
      },
    },
    (state) => states.push(state),
  );
  await tick();
  assert.equal(locks.length, 1);
  assert.equal(states.at(-1), "active");
  resume();
  resume();
  await tick();
  assert.equal(locks.length, 1);
  visible = false;
  resume();
  await tick();
  assert.equal(locks[0].released, true);
  visible = true;
  resume();
  await tick();
  assert.equal(locks.length, 2);
  stop();
  await tick();
  assert.equal(locks[1].released, true);
  assert.equal(unsubscribed, true);
  resume();
  await tick();
  assert.equal(locks.length, 2);
});
test("late wake locks are released after leaving and denied requests can retry", async () => {
  let resolve!: (value: Lock) => void;
  const stop = holdScreenAwake(
    {
      visible: () => true,
      request: () =>
        new Promise<Lock>((done) => {
          resolve = done;
        }),
      subscribe: () => () => {},
    },
    () => {},
  );
  await tick();
  stop();
  const late = new Lock();
  resolve(late);
  await tick();
  assert.equal(late.released, true);
  let resume = () => {},
    attempts = 0;
  const states: WakeState[] = [];
  const cleanup = holdScreenAwake(
    {
      visible: () => true,
      request: () => {
        if (++attempts === 1) throw new Error("Battery policy");
        return Promise.resolve(new Lock());
      },
      subscribe: (callback) => {
        resume = callback;
        return () => {};
      },
    },
    (state) => states.push(state),
  );
  await tick();
  assert.equal(states.at(-1), "denied");
  resume();
  await tick();
  assert.equal(states.at(-1), "active");
  cleanup();
});
test("screen wake preferences default on and respect saved opt-outs", () => {
  assert.equal(readKeepAwake({ getItem: () => null }, "key"), true);
  assert.equal(readKeepAwake({ getItem: () => "false" }, "key"), false);
  assert.equal(readKeepAwake({ getItem: () => "true" }, "key"), true);
  assert.equal(
    readKeepAwake(
      {
        getItem: () => {
          throw new Error("blocked");
        },
      },
      "key",
    ),
    true,
  );
});
