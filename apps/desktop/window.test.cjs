const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  enableReload,
  restoreBounds,
  loadOfflinePage,
} = require("./window.cjs");
test("F5 reloads the focused contents and Shift+F5 bypasses the cache", () => {
  const contents = new EventEmitter(),
    calls = [];
  contents.reload = () => calls.push("reload");
  contents.reloadIgnoringCache = () => calls.push("hard");
  enableReload(contents);
  for (const extra of [
    {},
    { shift: true },
    { isAutoRepeat: true },
    { key: "F4" },
    { type: "keyUp" },
    { alt: true },
  ]) {
    contents.emit(
      "before-input-event",
      { preventDefault: () => calls.push("prevent") },
      { key: "F5", type: "keyDown", ...extra },
    );
  }
  assert.deepEqual(calls, ["prevent", "reload", "prevent", "hard", "prevent"]);
});
test("window bounds survive negative monitor coordinates and fit after unplugging a display", () => {
  const display = (x) => ({
    getDisplayMatching: () => ({
      workArea: { x, y: 0, width: 1600, height: 900 },
    }),
  });
  const saved = { x: -1500, y: 80, width: 1300, height: 700 };
  assert.deepEqual(restoreBounds(saved, display(-1600)), saved);
  assert.deepEqual(restoreBounds(saved, display(0)), { ...saved, x: 0 });
  assert.deepEqual(
    restoreBounds({ ...saved, width: 1900, height: 1200 }, display(0)),
    { x: 0, y: 0, width: 1600, height: 900 },
  );
  assert.deepEqual(restoreBounds(undefined, display(0)), {});
  assert.deepEqual(restoreBounds({ ...saved, width: -10 }, display(0)), {});
});

const { outputKey, outputPlacement } = require("./window.cjs");
test("output placement follows an output across services but stays separate by account, kind and ID", () => {
  const link = (id, service = "a", kind = "audience") =>
    "https://example.org/slides/services/" +
    service.repeat(36) +
    "/" +
    kind +
    "#" +
    new URLSearchParams({
      output: JSON.stringify({ id, kind, name: service }),
      controls: service,
    });
  const key = outputKey(link("live"), "one");
  assert.ok(key);
  assert.equal(key, outputKey(link("live", "b"), "one"));
  assert.notEqual(key, outputKey(link("live"), "two"));
  assert.notEqual(key, outputKey(link("stream"), "one"));
  assert.notEqual(key, outputKey(link("live", "a", "confidence"), "one"));
  assert.equal(outputKey("https://example.org/slides", "one"), undefined);
  assert.equal(
    outputKey(link("live").split("#")[0] + "#output=bad", "one"),
    undefined,
  );
});
test("small output windows follow their monitor after rearranging displays", () => {
  const monitor = {
    id: 7,
    workArea: { x: -1920, y: 0, width: 1920, height: 1080 },
  };
  const primary = { id: 1, workArea: { x: 0, y: 0, width: 1280, height: 800 } };
  const bounds = { x: -1900, y: 40, width: 360, height: 240 };
  const saved = outputPlacement(
    {
      getNormalBounds: () => bounds,
      getBounds: () => bounds,
      isMaximized: () => true,
      isFullScreen: () => false,
      isMinimized: () => false,
    },
    { getDisplayMatching: () => monitor },
  );
  assert.equal(saved.maximized, true);
  const screen = {
    getAllDisplays: () => [
      primary,
      { ...monitor, workArea: { ...monitor.workArea, x: 1280, y: -100 } },
    ],
    getDisplayMatching: () => primary,
  };
  assert.deepEqual(restoreBounds(saved, screen, true), {
    ...bounds,
    x: 1300,
    y: -60,
  });
  screen.getAllDisplays = () => [primary];
  assert.deepEqual(restoreBounds(saved, screen, true), { ...bounds, x: 0 });
});

test("output fullscreen restores after monitor placement and Escape clears the preference", () => {
  const { restoreOutput } = require("./window.cjs");
  const monitor = {
    id: 9,
    workArea: { x: 1500, y: 0, width: 1920, height: 1040 },
  };
  const screen = {
    getDisplayMatching: () => monitor,
    getAllDisplays: () => [monitor],
  };
  const saved = {
    x: 120,
    y: 100,
    width: 650,
    height: 460,
    offsetX: 120,
    offsetY: 100,
    displayId: 9,
    fullScreen: true,
    maximized: false,
  };
  let full = false,
    bounds;
  const child = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isFullScreen: () => full,
    isMaximized: () => false,
    isMinimized: () => false,
    setBounds: (b) => (bounds = b),
    getBounds: () => bounds,
    setFullScreen: (value) => {
      assert.equal(bounds.x, 1620);
      full = value;
    },
  });
  const capture = restoreOutput(child, screen, saved);
  assert.equal(full, true);
  assert.equal(capture(), undefined);
  child.webContents.emit(
    "before-input-event",
    { preventDefault() {} },
    { type: "keyDown", key: "Escape" },
  );
  assert.equal(full, false);
  assert.deepEqual(capture(), { ...saved, fullScreen: false });
  screen.getAllDisplays = () => [];
  const fallback = restoreOutput(child, screen, saved);
  assert.equal(full, false);
  assert.equal(fallback(), undefined);
});

test("an aborted server request cannot cancel offline account startup", async () => {
  const server = "https://offline.example/";
  const target = server + "?epsilon-offline=test";
  const events = [];
  const load = (error) =>
    loadOfflinePage(
      {
        async loadURL(url) {
          assert.equal(url, target);
          if (error) throw error;
        },
      },
      target,
      () => events.push("loaded"),
      () => events.push("failed"),
    );
  await load({ errno: -3, url: server });
  assert.deepEqual(events, []);
  await load();
  await load({ errno: -3, url: target });
  await load({ errno: -2, url: server });
  await load(new Error("Offline page unavailable"));
  assert.deepEqual(events, ["loaded", "failed", "failed", "failed"]);
});
