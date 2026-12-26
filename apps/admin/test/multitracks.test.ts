import { test } from "node:test";
import assert from "node:assert/strict";
import {
  inferStemPart,
  arrangementInput,
  arrangementAudioInput,
  arrangementAudioPatch,
  partRoutingPatch,
  decibelsToGain,
  type Resource,
} from "@church/music-model";
import { preferredRoute, playbackRoute } from "../src/audio/routing";
import {
  changeOfflineMix,
  loadAudioPreferences,
  PreferenceWriter,
  preferenceWriter,
} from "../src/audio/preferences";
test("filenames identify all requested parts, including aliases, numbered stems and Spanish accents", () => {
  const examples = {
    "01_Click.wav": "click",
    "VocalGuide2.wav": "guide",
    "Full Mix.mp3": "reference",
    "AGtr_02.wav": "acoustic-guitar",
    "EGtr1.wav": "electric-guitar",
    "Synth Bass.wav": "bass",
    "DrumLoop.wav": "drums",
    "Shaker.wav": "percussion",
    "Electric Piano.wav": "piano",
    "Organ.wav": "keys",
    "Arps.wav": "keys",
    "02_arps_1.wav": "keys",
    "Violins.wav": "strings",
    "Trumpet.wav": "brass",
    "Alto Sax.wav": "woodwinds",
    "Choir.wav": "background-vocals",
    "Chorus.wav": "background-vocals",
    "BGV3.wav": "background-vocals",
    "BGVS.wav": "background-vocals",
    "Song_BGVS_02.wav": "background-vocals",
    "Tenor1.wav": "tenor",
    "Alto 2.wav": "alto",
    "SFX.wav": "fx",
    "Guía.wav": "guide",
    "GuitarraAcústica.wav": "acoustic-guitar",
  };
  for (const [name, expected] of Object.entries(examples))
    assert.equal(inferStemPart(name), expected, name);
  assert.equal(inferStemPart("Track_008.wav"), null);
});
test("personal song routing overrides part defaults; unavailable outputs fall back without changing saved choices", () => {
  const resource = {
    id: "00000000-0000-4000-8000-000000000001",
    part: "click",
  } as Resource;
  const defaults = { click: { kind: "mono" as const, channel: 2 } };
  const settings = arrangementAudioInput.parse({});
  assert.deepEqual(
    preferredRoute(resource, defaults, settings),
    defaults.click,
  );
  settings.tracks[resource.id] = {
    route: { kind: "mono", channel: 3 },
    volume: 0.3,
    muted: true,
  };
  const preferred = preferredRoute(resource, defaults, settings);
  assert.deepEqual(playbackRoute(preferred, 2), {
    kind: "stereo",
    firstChannel: 0,
  });
  assert.deepEqual(playbackRoute(preferred, 4), { kind: "mono", channel: 3 });
  assert.deepEqual(settings.tracks[resource.id].route, {
    kind: "mono",
    channel: 3,
  });
  delete settings.tracks[resource.id].route;
  assert.deepEqual(
    preferredRoute(resource, defaults, settings),
    defaults.click,
  );
});
test("shared level adjustment is decibels and preference payloads reject invalid levels, routes and unrelated accounts", () => {
  assert.equal(decibelsToGain(0), 1);
  assert.ok(Math.abs(decibelsToGain(-6) - 0.501187) < 0.000001);
  assert.equal(
    arrangementInput.safeParse({
      name: "Default",
      musicalKey: "G",
      playbackGainDb: 13,
    }).success,
    false,
  );
  assert.equal(arrangementAudioPatch.safeParse({ master: 3 }).success, false);
  assert.equal(
    partRoutingPatch.safeParse({
      part: "click",
      route: { kind: "stereo", firstChannel: 3 },
    }).success,
    false,
  );
  assert.equal(
    partRoutingPatch.safeParse({
      part: "click",
      route: null,
      userId: "someone-else",
    }).success,
    false,
  );
});
test("preference autosave coalesces slider changes, survives empty flushes and retains failed edits for retry", async () => {
  const saved: unknown[] = [];
  let fail = true;
  const writer = new PreferenceWriter(async (patch) => {
    if (fail) throw new Error("offline");
    saved.push(patch);
  });
  assert.equal(await writer.flush(), true);
  const id = "00000000-0000-4000-8000-000000000001";
  writer.enqueue({ resourceId: id, volume: 0.2 });
  writer.enqueue({ resourceId: id, volume: 0.7, muted: true });
  assert.equal(await writer.flush(), false);
  assert.equal(writer.state, "error");
  writer.enqueue({ resourceId: id, route: null });
  fail = false;
  assert.equal(await writer.flush(), true);
  assert.deepEqual(saved, [
    { resourceId: id, volume: 0.7, muted: true, route: null },
  ]);
  assert.equal(writer.state, "saved");
  writer.enqueue({ master: 0.7 });
  writer.enqueue({ masterMuted: true });
  writer.enqueue({ master: 0.8 });
  assert.equal(await writer.flush(), true);
  assert.deepEqual(saved.slice(1), [{ master: 0.8 }, { masterMuted: true }]);
});

test("dB faders put unity at 80 percent, reach silence and +6 dB, and round-trip saved gains", async () => {
  const { faderToGain, gainToFader, gainLabel } =
    await import("../src/audio/mixer");
  assert.equal(faderToGain(0), 0);
  assert.equal(faderToGain(0.8), 1);
  assert.equal(gainToFader(1), 0.8);
  assert.ok(Math.abs(faderToGain(1) - decibelsToGain(6)) < 1e-12);
  assert.equal(gainLabel(0), "−∞ dB");
  assert.equal(gainLabel(1), "0.0 dB");
  assert.equal(gainLabel(decibelsToGain(6)), "+6.0 dB");
  for (const gain of [
    0,
    0.01,
    0.25,
    0.8,
    1,
    decibelsToGain(3),
    decibelsToGain(6),
  ])
    assert.ok(Math.abs(faderToGain(gainToFader(gain)) - gain) < 1e-12);
  assert.equal(arrangementAudioInput.parse({}).master, 1);
  assert.equal(arrangementAudioInput.parse({ master: 0.8 }).master, 0.8);
  assert.equal(
    arrangementAudioPatch.safeParse({ master: decibelsToGain(6) }).success,
    true,
  );
  assert.equal(
    arrangementAudioPatch.safeParse({ master: decibelsToGain(6.1) }).success,
    false,
  );
});
test("mixer ordering prioritizes click and guide, alphabetizes instruments, numbers duplicates and puts reference last", async () => {
  const { orderedMixerChannels } = await import("../src/audio/mixer");
  const stems = [
    { id: "a", part: "reference", name: "Reference" },
    { id: "b", part: "electric-guitar", name: "EG 10" },
    { id: "c", part: "guide", name: "Guide" },
    { id: "d", part: "click", name: "Click" },
    { id: "e", part: "electric-guitar", name: "EG 2" },
    { id: "f", part: "acoustic-guitar", name: "Acoustic" },
    { id: "g", part: "strings", name: "Strings" },
    { id: "h", part: "background-vocals", name: "Choir" },
  ] as Resource[];
  const result = orderedMixerChannels(stems);
  assert.deepEqual(
    result.map((item) => item.name),
    ["Click", "Guide", "AG", "BGVS", "EG 1", "EG 2", "Strings", "Reference"],
  );
  assert.deepEqual(
    result.map((item) => item.stem.id),
    ["d", "c", "f", "h", "e", "b", "g", "a"],
  );
  assert.equal(stems[0].id, "a");
  const unmapped = [
    { id: "i", name: "Layer.02.wav", part: null },
    { id: "j", name: "Room", part: null },
  ] as Resource[];
  assert.deepEqual(
    orderedMixerChannels(unmapped).map(({ name }) => name),
    ["Layer.02", "Room"],
  );
});

test("failed mix saves retry automatically without replacing newer edits", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  let offline = true;
  const saved: unknown[] = [];
  const writer = new PreferenceWriter(async (patch) => {
    if (offline) throw new Error("offline");
    saved.push(patch);
  });
  writer.enqueue({ master: 1.2 });
  assert.equal(await writer.flush(), false);
  assert.equal(writer.state, "error");
  offline = false;
  context.mock.timers.tick(1000);
  assert.equal(await writer.flush(), true);
  assert.deepEqual(saved, [{ master: 1.2 }]);
  assert.equal(writer.state, "saved");
});

test("offline mixes and pending writes are scoped independently for Charts and Slides", async () => {
  const userId = "audio-fixture",
    arrangementId = "00000000-0000-4000-8000-000000000002";
  const resourceId = "00000000-0000-4000-8000-000000000003";
  const cache = new Map<string, string>([
    [
      `epsilon.audio.mix:${userId}:${arrangementId}`,
      JSON.stringify({ master: 0.5, tracks: {} }),
    ],
  ]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => cache.get(key) ?? null,
      setItem: (key: string, value: string) => cache.set(key, value),
    },
  });
  try {
    const signal = new AbortController().signal;
    changeOfflineMix(
      userId,
      arrangementId,
      { resourceId, solo: true, muted: true },
      "slides",
    );
    changeOfflineMix(
      userId,
      arrangementId,
      { resourceId, solo: false, volume: 0.8 },
      "charts",
    );
    const routes = { click: { kind: "mono", channel: 3 } };
    cache.set("epsilon.audio.defaults:" + userId, JSON.stringify(routes));
    const charts = await loadAudioPreferences(
      userId,
      arrangementId,
      signal,
      true,
    );
    const slides = await loadAudioPreferences(
      userId,
      arrangementId,
      signal,
      true,
      "slides",
    );
    const shared = await loadAudioPreferences(
      userId,
      arrangementId,
      signal,
      true,
      "slides",
      "charts",
    );
    assert.deepEqual(shared.defaults, routes);
    assert.deepEqual(slides.defaults, {});
    assert.deepEqual(shared.arrangement, slides.arrangement);
    assert.deepEqual(charts.arrangement, {
      master: 0.5,
      masterMuted: false,
      tracks: { [resourceId]: { solo: false, volume: 0.8 } },
    });
    assert.deepEqual(slides.arrangement, {
      master: 1,
      masterMuted: false,
      tracks: { [resourceId]: { solo: true, muted: true } },
    });
    assert.notEqual(
      preferenceWriter(userId, arrangementId),
      preferenceWriter(userId, arrangementId, "slides"),
    );
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
