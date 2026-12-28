import {
  ensureSettingsHistory,
  settingsSections,
} from "../src/settings-navigation";

import { test } from "node:test";
import assert from "node:assert/strict";
import { openAppRoute, writeChartRoute } from "../src/routes";

test("late chart updates leave Home and settings URLs intact", (t) => {
  const url = new URL("https://example.test/charts");
  Object.assign(globalThis, {
    location: url,
    history: {
      replaceState(_state: unknown, _title: string, path: string) {
        url.href = new URL(path, url).href;
      },
    },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "location");
    Reflect.deleteProperty(globalThis, "history");
  });
  writeChartRoute("/charts/services/one", { page: 2 });
  assert.equal(url.pathname + url.search, "/charts/services/one?page=2");
  for (const destination of ["/", "/account", "/charts/settings"]) {
    url.href = new URL(destination, url).href;
    writeChartRoute("/charts/services/one", { page: 3 });
    writeChartRoute("/charts/songs/two");
    assert.equal(url.pathname + url.search, destination);
  }
});

test("system settings default to data management", () => {
  assert.equal(settingsSections.settings[0], "data-management");
});

test("account settings expose one display and storage page and direct workspace controls", () => {
  assert.deepEqual(settingsSections.account, [
    "profile",
    "password",
    "display",
    "preferences",
    "audio",
    "pedals",
    "outputs",
    "storage",
    "connections",
  ]);
});

function setupHistory(t: import("node:test").TestContext) {
  const workspace = "/slides/services/one?slide=3";
  const url = new URL(workspace, "https://example.test");
  const entries: { url: string; state: unknown }[] = [
    { url: workspace, state: null },
  ];
  const history = {
    get state() {
      return entries.at(-1)!.state as { globalSettings: unknown };
    },
    pushState(state: unknown, _title: string, path: string) {
      url.href = new URL(path, url).href;
      entries.push({ url: path, state });
    },
    replaceState(state: unknown, _title: string, path?: string) {
      if (path) url.href = new URL(path, url).href;
      entries[entries.length - 1] = { url: url.pathname + url.search, state };
    },
  };
  Object.assign(globalThis, {
    location: url,
    history,
    window: new EventTarget(),
  });
  t.after(() => {
    for (const key of ["location", "history", "window"])
      Reflect.deleteProperty(globalThis, key);
  });
  return { history, entries, workspace, url };
}
test("app settings preserve the workspace and push a separate phone detail entry", (t) => {
  const { history, entries, workspace } = setupHistory(t);
  openAppRoute("/account");
  openAppRoute("/account?section=outputs");
  assert.deepEqual(history.state.globalSettings, { workspace, depth: 2 });
  assert.deepEqual(
    entries.map((entry) => entry.url),
    [workspace, "/account", "/account?section=outputs"],
  );
  openAppRoute("/account?section=audio", "replace");
  assert.equal(entries.length, 3);
  assert.deepEqual(history.state.globalSettings, { workspace, depth: 2 });
});

test("phone system settings open on the menu until a section is chosen", (t) => {
  const { history, entries, workspace } = setupHistory(t);
  openAppRoute("/settings");
  ensureSettingsHistory("settings", undefined, true);
  assert.deepEqual(
    entries.map((entry) => entry.url),
    [workspace, "/settings"],
  );
  assert.deepEqual(history.state.globalSettings, { workspace, depth: 1 });
  openAppRoute("/settings?section=data-management");
  ensureSettingsHistory("settings", "data-management", true);
  assert.deepEqual(
    entries.map((entry) => entry.url),
    [workspace, "/settings", "/settings?section=data-management"],
  );
  assert.deepEqual(history.state.globalSettings, { workspace, depth: 2 });
});
test("a bookmarked phone settings page preserves the selected section", (t) => {
  const { entries, url } = setupHistory(t);
  url.href = new URL("/settings?section=appearance", url).href;
  ensureSettingsHistory("settings", "appearance", true);
  assert.deepEqual(
    entries.map((entry) => entry.url),
    ["/", "/settings", "/settings?section=appearance"],
  );
});
