import { test } from "node:test";
import assert from "node:assert/strict";
import { AudioDesk, audioState } from "../src/slides/audio-desk";

function setup() {
  const desk = new AudioDesk();
  const calls: unknown[] = [];
  const state = {
    mixer: true,
    ready: true,
    working: false,
    loading: false,
    buffering: false,
    playing: false,
    position: 0,
    duration: 12,
    fading: false,
    active: false,
  };
  desk.parts.bar = () => ({
    state,
    toggle: () => calls.push("toggle"),
    seek: (n) => calls.push(n),
    fade: () => calls.push("fade"),
  });
  desk.parts.track = () => ({
    outputs: 4,
    channels: [
      {
        id: "keys",
        name: "Keys",
        volume: 1,
        level: 0,
        muted: false,
        setVolume: (v) => calls.push(v),
        toggleMute: () => calls.push("mute"),
        routeTo: (v) => calls.push(v),
      },
    ],
  });
  return { desk, state, calls };
}
test("remote audio respects host readiness, bounds seeks and ignores repeated play commands", () => {
  const { desk, state, calls } = setup();
  state.loading = true;
  desk.apply({ type: "play" });
  state.loading = false;
  desk.apply({ type: "play" });
  state.playing = true;
  desk.apply({ type: "play" });
  desk.apply({ type: "seek", seconds: Infinity });
  desk.apply({ type: "seek", seconds: 15 });
  desk.apply({ type: "fade" });
  state.fading = true;
  desk.apply({ type: "fade" });
  assert.deepEqual(calls, ["toggle", 12, "fade"]);
});
test("mixer snapshots are opt-in and changes are limited to available strips and outputs", () => {
  const { desk, calls } = setup();
  assert.equal(desk.snapshot(false).track, undefined);
  const wire = audioState.parse(
    JSON.parse(JSON.stringify(desk.snapshot(true))),
  );
  assert.equal(wire.track?.channels[0].name, "Keys");
  for (const change of [
    { volume: 3 },
    { volume: 0.6 },
    { muted: false },
    { muted: true },
    { route: "mono:4" },
    { route: "stereo:1" },
    { route: "stereo:2" },
  ])
    desk.apply({ type: "mix", bank: "track", id: "keys", change });
  assert.deepEqual(calls, [0.6, "mute", "stereo:2"]);
});
