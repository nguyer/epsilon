import { test } from "node:test";
import assert from "node:assert/strict";
import { AudioDesk } from "../src/slides/audio-desk";
import { Drift, Follower, sample } from "../src/slides/shared-transport";
function fixture() {
  const desk = new AudioDesk(),
    follower = new Follower();
  const t = {
    token: "token",
    item: "song",
    index: 0,
    track: "mix",
    at: 10000,
    playing: true,
    position: 4,
    fading: false,
  };
  const calls: unknown[] = [];
  const bar = {
    ready: true,
    loading: false,
    buffering: false,
    working: false,
    mixer: false,
    playing: false,
    position: 0,
    duration: 90,
    fading: false,
    active: false,
  };
  const clock = {
    position: 0,
    playing: false,
    align(position: number, playing: boolean) {
      calls.push([position, playing]);
      this.position = position;
      this.playing = playing;
    },
  };
  desk.parts.program = () => ({ id: "song", choose: (id) => calls.push(id) });
  desk.parts.entry = () => ({ index: 0, choose: (index) => calls.push(index) });
  desk.parts.source = () => ({
    selector: { selected: "mix", choices: [{ id: "other", name: "Other" }] },
    choose: (id) => calls.push(id),
  });
  desk.parts.clock = () => clock;
  desk.parts.bar = () => ({ state: bar, fade: () => calls.push("fade") });
  return { desk, follower, t, calls, bar, clock };
}
test("late join advances by packet age, pause and paused seeks stay at the exact requested time", () => {
  const { desk, follower, t, calls } = fixture();
  follower.follow(desk, t, 10250);
  follower.follow(desk, { ...t, playing: false }, 10300);
  follower.follow(desk, { ...t, playing: false, position: 10 }, 10400);
  assert.deepEqual(calls, [
    [4.25, true],
    [4, false],
    [10, false],
  ]);
});
test("stale frames, loading and transient jitter do not restart audio", () => {
  const { desk, follower, t, calls, clock, bar } = fixture();
  follower.follow(desk, t, 13000);
  bar.loading = true;
  follower.follow(desk, t, 10000);
  bar.loading = false;
  clock.playing = true;
  clock.position = 4;
  follower.follow(desk, t, 10200);
  follower.follow(desk, t, 10030);
  assert.deepEqual(calls, []);
});
test("a single seek jumps promptly, accumulated drift corrects only after persistence and with a cooldown", () => {
  const d = new Drift();
  assert.equal(d.check(-5, 100, true), true);
  assert.equal(d.check(0.13, 500, true), false);
  assert.equal(d.check(0.12, 2000, true), false);
  assert.equal(d.check(0.12, 3200, true), true);
  assert.equal(d.check(0.12, 3400, true), false);
  assert.equal(d.check(0.01, 3800, true), false);
  assert.equal(d.check(0.15, 4500, true), false);
});
test("mount the right item, playlist entry and mix before touching its transport", () => {
  const { desk, follower, t, calls } = fixture();
  follower.follow(desk, { ...t, item: "other song" }, 10000);
  follower.follow(desk, { ...t, index: 3 }, 10000);
  follower.follow(desk, { ...t, track: "other" }, 10000);
  assert.deepEqual(calls, ["other song", 3, "other"]);
});
test("repeated fade snapshots run once", () => {
  const { desk, follower, t, calls, bar } = fixture();
  bar.playing = true;
  for (let i = 0; i < 3; i++)
    follower.follow(desk, { ...t, fading: true }, 10000 + i * 400);
  assert.deepEqual(calls, ["fade"]);
});

test("a native follower ahead of the host slows down without restarting", () => {
  const { desk, follower, t, clock, calls } = fixture();
  clock.playing = true;
  clock.position = 4.1;
  const errors: number[] = [];
  desk.parts.clock = () => ({
    ...clock,
    steer: (error) => {
      errors.push(error);
      return true;
    },
  });
  follower.follow(desk, t, 10040);
  assert.ok(Math.abs(errors[0] + 0.06) < 1e-6);
  assert.deepEqual(calls, []);
});

test("Slides samples the actual playing item and mix and ignores buffering", () => {
  const { desk, clock, bar } = fixture();
  clock.playing = true;
  clock.position = 3.41;
  const current = sample(desk, 123);
  assert.equal(current?.position, 3.41);
  assert.equal(current?.playing, true);
  assert.equal(current?.item, "song");
  assert.equal(current?.track, "mix");
  bar.buffering = true;
  assert.equal(sample(desk, 124), undefined);
});
