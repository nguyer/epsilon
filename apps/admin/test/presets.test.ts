import { test } from "node:test";
import assert from "node:assert/strict";
import type { RehearsalPreset } from "@church/music-model";
import {
  PRESET_STORAGE_KEY,
  readPresetLibrary,
  savePreset,
  preparePreset,
  resolvePreset,
  unresolvedTracks,
} from "../src/audio/presets";
const arrangement = "00000000-0000-4000-8000-000000000001",
  stem = "00000000-0000-4000-8000-000000000002",
  newStem = "00000000-0000-4000-8000-000000000003";
class MemoryStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}
const preset = (): RehearsalPreset => ({
  id: "preset-one",
  name: "Zoom L6max",
  arrangementId: arrangement,
  mix: {
    master: 0.35,
    tracks: {
      [stem]: { volume: 0.7, muted: true, route: { kind: "mono", channel: 3 } },
    },
  },
});
test("named mix and routing survive reopening; separate browser stores remain independent", () => {
  const ipad = new MemoryStorage(),
    android = new MemoryStorage();
  savePreset(ipad, preset(), false);
  assert.deepEqual(readPresetLibrary(ipad).presets[0], preset());
  assert.deepEqual(readPresetLibrary(android).presets, []);
  savePreset(
    android,
    {
      ...preset(),
      name: "Stereo rehearsal",
      mix: {
        master: 0.5,
        tracks: {
          [stem]: {
            volume: 1,
            muted: false,
            route: { kind: "stereo", firstChannel: 0 },
          },
        },
      },
    },
    false,
  );
  assert.equal(readPresetLibrary(ipad).presets[0].name, "Zoom L6max");
});
test("save-as preserves the original; update does not clobber presets saved by another tab", () => {
  const storage = new MemoryStorage();
  savePreset(storage, preset(), false);
  savePreset(
    storage,
    { ...preset(), id: "preset-two", name: "Personal rehearsal" },
    false,
  );
  savePreset(storage, { ...preset(), name: "Zoom renamed" }, true);
  const saved = readPresetLibrary(storage).presets;
  assert.equal(saved.length, 2);
  assert.equal(saved[0].name, "Zoom renamed");
  assert.equal(saved[1].name, "Personal rehearsal");
  assert.throws(
    () =>
      savePreset(
        storage,
        { ...preset(), id: "third", name: "  personal rehearsal  " },
        false,
      ),
    /already used/,
  );
  assert.throws(
    () => savePreset(storage, { ...preset(), id: "missing" }, true),
    /no longer available/,
  );
});
test("four-channel preset remains blocked on stereo until the route is explicitly adjusted", () => {
  const plan = preparePreset(preset(), arrangement, [{ id: stem }]);
  assert.deepEqual(unresolvedTracks(plan, 2), [stem]);
  assert.throws(() => resolvePreset(plan, 2), /Choose an available/);
  plan.tracks[stem].route = { kind: "stereo", firstChannel: 0 };
  const mix = resolvePreset(plan, 2);
  assert.equal(mix.master, 0.35);
  assert.equal(mix.tracks[stem].muted, true);
  assert.equal(mix.tracks[stem].volume, 0.7);
  assert.deepEqual(preset().mix.tracks[stem].route, {
    kind: "mono",
    channel: 3,
  });
});
test("new stems require a route, removed stems are omitted, other arrangements are rejected", () => {
  const plan = preparePreset(preset(), arrangement, [{ id: newStem }]);
  assert.equal(plan.removed, 1);
  assert.deepEqual(unresolvedTracks(plan, 4), [newStem]);
  assert.throws(() => resolvePreset(plan, 4), /Choose an available/);
  plan.tracks[newStem].route = { kind: "stereo", firstChannel: 0 };
  assert.deepEqual(Object.keys(resolvePreset(plan, 4).tracks), [newStem]);
  assert.throws(
    () => preparePreset(preset(), newStem, [{ id: stem }]),
    /different arrangement/,
  );
});
test("corrupt, future-version and invalid preset data are preserved rather than overwritten", () => {
  for (const raw of [
    "bad json",
    '{"version":2,"presets":[]}',
    JSON.stringify({
      version: 1,
      presets: [{ ...preset(), mix: { master: 2, tracks: {} } }],
    }),
  ]) {
    const storage = new MemoryStorage();
    storage.setItem(PRESET_STORAGE_KEY, raw);
    assert.throws(() => readPresetLibrary(storage), /not been overwritten/);
    assert.throws(() => savePreset(storage, preset(), false));
    assert.equal(storage.getItem(PRESET_STORAGE_KEY), raw);
  }
});
test("a browser storage failure is reported and does not claim the preset was saved", () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("Quota exceeded");
    },
  };
  assert.throws(() => savePreset(storage, preset(), false), /Quota/);
});
