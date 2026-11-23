import { test } from "node:test";
import assert from "node:assert/strict";
import {
  connectWavChunk,
  chunkOverlap,
  chunkGuardFrames,
} from "../src/audio/chunk-playback";
type Automation = { kind: "set" | "ramp"; value: number; time: number };
function fixture() {
  const events: Automation[] = [];
  const envelope = {
    gain: {
      value: 1,
      setValueAtTime: (value: number, time: number) =>
        events.push({ kind: "set", value, time }),
      linearRampToValueAtTime: (value: number, time: number) =>
        events.push({ kind: "ramp", value, time }),
    },
    connect: () => {},
  };
  const source = { buffer: null, connect: () => {} };
  return {
    events,
    context: {
      createBufferSource: () => source,
      createGain: () => envelope,
    } as unknown as AudioContext,
  };
}
function gainAt(events: Automation[], time: number) {
  let previous = { value: 1, time: 0 };
  for (const event of events) {
    if (time < event.time)
      return event.kind === "ramp"
        ? previous.value +
            ((event.value - previous.value) * (time - previous.time)) /
              (event.time - previous.time)
        : previous.value;
    previous = event;
  }
  return previous.value;
}
test("chunk overlap ramps sum to unity throughout the entire join, with silent resampler pre-roll", () => {
  const outgoing = fixture(),
    incoming = fixture(),
    guard = chunkGuardFrames(48000) / 48000;
  connectWavChunk(
    outgoing.context,
    { buffer: {} as AudioBuffer, offset: 0 },
    0,
    2,
    10,
    0,
    5,
    {} as AudioNode,
  );
  const next = connectWavChunk(
    incoming.context,
    { buffer: {} as AudioBuffer, offset: guard },
    2,
    4,
    12,
    0,
    5,
    {} as AudioNode,
  );
  assert.equal(
    next.envelope.gain.value,
    0,
    "Silent defaults also cover render-frame rounding before the first event",
  );
  assert.ok(next.readWhen < 12 - chunkOverlap);
  assert.equal(gainAt(incoming.events, next.readWhen), 0);
  for (let i = 0; i <= 200; i++) {
    const time = 12 - chunkOverlap + (2 * chunkOverlap * i) / 200;
    assert.ok(
      Math.abs(
        gainAt(outgoing.events, time) + gainAt(incoming.events, time) - 1,
      ) < 1e-10,
    );
  }
});
test("seek prefixes are silent until the shared start and final chunks do not fade before the file ends", () => {
  const { context, events } = fixture();
  const chunk = connectWavChunk(
    context,
    { buffer: {} as AudioBuffer, offset: 0.005 },
    1.1234567,
    1.2,
    20,
    1.1234567,
    1.2,
    {} as AudioNode,
  );
  assert.equal(chunk.readWhen, 19.995);
  assert.equal(gainAt(events, 19.999), 0);
  assert.equal(gainAt(events, 20), 1);
  assert.equal(gainAt(events, 20.076), 1);
  assert.equal(events.filter((event) => event.kind === "ramp").length, 0);
});
