import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readBooleanSetting,
  chartsTracksKey,
  chartsLightModeKey,
  chartsLyricsOnlyKey,
} from "../src/browser-setting";
import {
  defaultAccent,
  readWorkspaceTheme,
  resolveTheme,
  saveWorkspaceTheme,
} from "../src/appearance";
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
test("workspace themes preserve legacy choices and resolve system and account independently", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  assert.equal(readWorkspaceTheme(storage, "slides"), "dark");
  assert.equal(readWorkspaceTheme(storage, "charts"), "dark");
  storage.setItem(chartsLightModeKey, "true");
  storage.setItem("church.slides.appearance", "light");
  assert.equal(readWorkspaceTheme(storage, "charts"), "light");
  assert.equal(readWorkspaceTheme(storage, "slides"), "light");
  assert.equal(saveWorkspaceTheme(storage, "charts", "epsilon"), true);
  assert.equal(saveWorkspaceTheme(storage, "slides", "system"), true);
  assert.equal(
    resolveTheme(readWorkspaceTheme(storage, "charts"), "dark", "light"),
    "light",
  );
  assert.equal(
    resolveTheme(readWorkspaceTheme(storage, "slides"), "dark", "light"),
    "dark",
  );
  assert.notEqual(defaultAccent("light"), defaultAccent("dark"));
  const unavailable = {
    getItem: () => {
      throw new Error("unavailable");
    },
    setItem: () => {
      throw new Error("unavailable");
    },
  };
  assert.equal(readWorkspaceTheme(unavailable, "slides"), "dark");
  assert.equal(saveWorkspaceTheme(unavailable, "charts", "system"), false);
});
