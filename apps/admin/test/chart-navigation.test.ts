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

test("app settings preserve the workspace and push a separate phone detail entry", (t) => {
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
  openAppRoute("/account");
  openAppRoute("/account?app=slides");
  openAppRoute("/account?app=slides&section=outputs");
  assert.deepEqual(history.state.globalSettings, { workspace, depth: 3 });
  assert.deepEqual(
    entries.map((entry) => entry.url),
    [
      workspace,
      "/account",
      "/account?app=slides",
      "/account?app=slides&section=outputs",
    ],
  );
  openAppRoute("/account?app=slides&section=audio", "replace");
  assert.equal(entries.length, 4);
  assert.deepEqual(history.state.globalSettings, { workspace, depth: 3 });
});
