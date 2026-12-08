import { test } from "node:test";
import assert from "node:assert/strict";
import { type Pad, type Resource } from "@church/music-model";
import {
  padCrossfadeIn,
  padEnvelope,
  padEnvelopeValue,
} from "../src/audio/pad-envelope";
import {
  padChannelName,
  padParts,
  padResources,
} from "../src/musician/pad-selection";

test("pad parts are selected in the song's sounding key, including enharmonic spellings", () => {
  const part: Resource = {
    id: "one",
    name: "Pad.wav",
    kind: "stem",
    mime: "audio/wav",
    bytes: 100,
    musicalKey: "Ab",
  };
  const pad: Pad = {
    id: "pad",
    name: "Ambient",
    resources: [part, { ...part, id: "two", musicalKey: "G" }],
    trashedResources: [],
  };
  assert.deepEqual(padParts(pad, "G#"), [part]);
  assert.deepEqual(padParts(pad, "D"), []);
  assert.deepEqual(padParts(pad, undefined), []);
});

test("eased pad fades start and end gently and can be reversed from the current level", () => {
  const fade = padEnvelope(0, 1, 3, 8, true);
  assert.equal(padEnvelopeValue(fade, 3), 0);
  assert.ok(padEnvelopeValue(fade, 4) < 0.125);
  assert.equal(padEnvelopeValue(fade, 7), 0.5);
  const stop = padEnvelope(padEnvelopeValue(fade, 7), 0, 7, 8, true);
  assert.equal(padEnvelopeValue(stop, 7), 0.5);
  assert.equal(padEnvelopeValue(stop, 11), 0.125);
  assert.ok(padEnvelopeValue(stop, 14) < 0.001);
  assert.equal(padEnvelopeValue(stop, 15), 0);
  assert.equal(padEnvelopeValue(padEnvelope(0.5, 0, 7, 8, false), 11), 0.25);
  assert.equal(padEnvelopeValue(padEnvelope(1, 0, 7, 0, false), 7), 0);
  assert.equal(padEnvelopeValue(padEnvelope(0, 1, 7, 8, false), 9), 0.25);
});

test("pad labels omit leading note tokens and extensions while preserving instrument names", () => {
  assert.equal(padChannelName("Bb Base.wav"), "Base");
  assert.equal(padChannelName("F♯ - Soft pad.wav"), "Soft pad");
  assert.equal(padChannelName("C#_Analog 2.flac"), "Analog 2");
  assert.equal(padChannelName("Bass pad.wav"), "Bass pad");
  assert.equal(padChannelName("Bb.wav"), "Bb");
});

test("pad downloads respect arrangement choices and keys and deduplicate shared recordings", () => {
  const part = {
    id: "pad-g",
    name: "G Pad.wav",
    kind: "stem",
    musicalKey: "G",
    bytes: 48,
    mime: "audio/wav",
  } as const;
  const other = { ...part, id: "pad-d", musicalKey: "D" } as const;
  const catalog = [
    { id: "one", name: "Pad 1", resources: [part], trashedResources: [] },
    { id: "two", name: "Pad 2", resources: [other], trashedResources: [] },
  ];
  assert.deepEqual(
    padResources(catalog, { second: "", fourth: "one" }, [
      { arrangementId: "first", musicalKey: "G" },
      { arrangementId: "second", musicalKey: "D" },
      { arrangementId: "third", musicalKey: "G" },
      { arrangementId: "fourth", musicalKey: "D" },
      { arrangementId: "fifth", musicalKey: "D" },
    ]),
    [part, other],
  );
});

test("pad crossfades preserve the outgoing curve and pair it with equal-power gain", () => {
  const at = 3;
  const seconds = 8;
  for (const eased of [true, false]) {
    const outgoing = padEnvelope(1, 0, at, seconds, eased);
    const incoming = padCrossfadeIn(at, seconds, eased);
    assert.equal(padEnvelopeValue(incoming, at), 0);
    assert.equal(padEnvelopeValue(incoming, at + seconds), 1);
    const midpoint = at + seconds / 2;
    assert.equal(padEnvelopeValue(outgoing, midpoint), eased ? 0.25 : 0.5);
    for (let i = 0; i <= 256; i++) {
      const time = at + (seconds * i) / 256;
      const power =
        padEnvelopeValue(outgoing, time) ** 2 +
        padEnvelopeValue(incoming, time) ** 2;
      assert.ok(Math.abs(1 - power) < 0.005);
    }
  }
  assert.equal(padEnvelopeValue(padCrossfadeIn(at, 0, true), at), 1);
});
