import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readBooleanSetting,
  chartsTracksKey,
  chartsLightModeKey,
  chartsLyricsOnlyKey,
} from "../src/browser-setting";
import {
  readAppearance,
  saveAppearance,
  appearanceKey,
} from "../src/slides/appearance";
test("Charts preferences restore explicit choices and default to tracks enabled and dark mode", () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null };
  assert.equal(readBooleanSetting(storage, chartsTracksKey, true), true);
  assert.equal(readBooleanSetting(storage, chartsLightModeKey, false), false);
  assert.equal(readBooleanSetting(storage, chartsLyricsOnlyKey, false), false);
  values.set(chartsTracksKey, "false");
  values.set(chartsLightModeKey, "true");
  values.set(chartsLyricsOnlyKey, "true");
  assert.equal(readBooleanSetting(storage, chartsLyricsOnlyKey, false), true);
  assert.equal(readBooleanSetting(storage, chartsTracksKey, true), false);
  assert.equal(readBooleanSetting(storage, chartsLightModeKey, false), true);
  values.set(chartsTracksKey, "invalid");
  assert.equal(readBooleanSetting(storage, chartsTracksKey, true), true);
});
test("Slides defaults to dark while preserving a saved light choice and tolerating unavailable storage", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  assert.equal(readAppearance(storage), "dark");
  assert.equal(saveAppearance(storage, "light"), true);
  assert.equal(values.get(appearanceKey), "light");
  assert.equal(readAppearance(storage), "light");
  const unavailable = {
    getItem: () => {
      throw new Error("unavailable");
    },
  };
  assert.equal(readAppearance(unavailable), "dark");
  assert.equal(readBooleanSetting(unavailable, chartsTracksKey, true), true);
});
