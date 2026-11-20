import { test } from "node:test";
import assert from "node:assert/strict";
import {
  reconnectPreferences,
  mixForOutputs,
  type ReconnectSnapshot,
} from "../src/audio/reconnection";
import { type Resource } from "@church/music-model";
const click = {
  id: "00000000-0000-4000-8000-000000000001",
  part: "click",
} as Resource;
const guide = {
  id: "00000000-0000-4000-8000-000000000002",
  part: "guide",
} as Resource;
test("reconnect reloads changed part defaults, restores available routes and preserves unsaved mix overrides", async () => {
  const snapshot: ReconnectSnapshot = {
    position: 42,
    defaults: {},
    arrangement: {
      master: 0.8,
      masterMuted: true,
      tracks: {
        [click.id]: { volume: 0.35, muted: true },
        [guide.id]: { volume: 0.7, muted: false },
      },
    },
  };
  const fresh = await reconnectPreferences(snapshot, async () => ({
    routes: {
      click: { kind: "mono", channel: 2 },
      guide: { kind: "mono", channel: 3 },
    },
  }));
  const fallback = mixForOutputs([click, guide], fresh, 2);
  assert.deepEqual(fallback.tracks[click.id].route, {
    kind: "stereo",
    firstChannel: 0,
  });
  const restored = mixForOutputs([click, guide], fresh, 4);
  assert.deepEqual(restored.tracks[click.id], {
    volume: 0.35,
    muted: true,
    route: { kind: "mono", channel: 2 },
  });
  assert.deepEqual(restored.tracks[guide.id].route, {
    kind: "mono",
    channel: 3,
  });
  assert.equal(fresh.position, 42);
  assert.equal(fresh.arrangement.masterMuted, true);
  assert.equal(restored.master, 0.8);
  assert.deepEqual(snapshot.defaults, {});
  fresh.arrangement.tracks[guide.id].route = { kind: "mono", channel: 1 };
  assert.deepEqual(mixForOutputs([guide], fresh, 4).tracks[guide.id].route, {
    kind: "mono",
    channel: 1,
  });
});
test("reconnect can use last known defaults if preference refresh fails", async () => {
  const snapshot: ReconnectSnapshot = {
    position: 9,
    defaults: { click: { kind: "mono", channel: 2 } },
    arrangement: { master: 1, masterMuted: false, tracks: {} },
  };
  const fresh = await reconnectPreferences(snapshot, async () => {
    throw new Error("offline");
  });
  assert.deepEqual(mixForOutputs([click], fresh, 4).tracks[click.id].route, {
    kind: "mono",
    channel: 2,
  });
  assert.deepEqual(snapshot.defaults.click, { kind: "mono", channel: 2 });
});
