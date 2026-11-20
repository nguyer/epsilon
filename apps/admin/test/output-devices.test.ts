import { test } from "node:test";
import assert from "node:assert/strict";
import { watchAudioOutputs } from "../src/audio/output-devices";
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
function fixture() {
  let ids = ["built-in"],
    channels = 2,
    unavailable = false,
    changes = 0;
  const media = Object.assign(new EventTarget(), {
    enumerateDevices: async () => {
      if (unavailable) throw new Error("not permitted");
      return ids.map((id) => ({
        kind: "audiooutput",
        deviceId: id,
        groupId: id,
        label: id,
      })) as MediaDeviceInfo[];
    },
  });
  const context = Object.assign(new EventTarget(), { state: "running" });
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const windowTarget = new EventTarget();
  const options = {
    context,
    channels: 2,
    media,
    page,
    windowTarget,
    probe: async () => channels,
    onChange: () => {
      changes++;
    },
  };
  return {
    media,
    context,
    page,
    windowTarget,
    options,
    get changes() {
      return changes;
    },
    device: (value: string[]) => {
      ids = value;
    },
    capacity: (value: number) => {
      channels = value;
    },
    deny: () => {
      unavailable = true;
    },
  };
}
test("unchanged outputs, input-only changes and normal focus do not interrupt playback", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(),
    stop = watchAudioOutputs(f.options);
  t.mock.timers.tick(300);
  await settle();
  f.media.dispatchEvent(new Event("devicechange"));
  f.windowTarget.dispatchEvent(new Event("focus"));
  f.context.state = "suspended";
  f.page.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 0);
  stop();
});
test("same-capacity device swaps and event bursts request one reconnect", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(),
    stop = watchAudioOutputs(f.options);
  t.mock.timers.tick(300);
  await settle();
  f.device(["usb"]);
  for (let i = 0; i < 6; i++) f.media.dispatchEvent(new Event("devicechange"));
  t.mock.timers.tick(299);
  await settle();
  assert.equal(f.changes, 0);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(f.changes, 1);
  f.context.dispatchEvent(new Event("sinkchange"));
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(f.changes, 1);
  stop();
});
test("foreground checks detect changed channel capacity even without device-list permission", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  f.deny();
  const stop = watchAudioOutputs(f.options);
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 0);
  f.capacity(4);
  f.windowTarget.dispatchEvent(new Event("focus"));
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 1);
  stop();
});
test("hidden foreground events are ignored; interrupted contexts and sink changes are detected", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(),
    stop = watchAudioOutputs(f.options);
  t.mock.timers.tick(300);
  await settle();
  f.page.visibilityState = "hidden";
  f.capacity(4);
  f.page.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 0);
  f.context.state = "interrupted";
  f.context.dispatchEvent(new Event("statechange"));
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 1);
  stop();
  const g = fixture(),
    stopG = watchAudioOutputs(g.options);
  t.mock.timers.tick(300);
  await settle();
  g.context.dispatchEvent(new Event("sinkchange"));
  t.mock.timers.tick(300);
  await settle();
  assert.equal(g.changes, 1);
  stopG();
});
test("a device event with hidden device identities reconnects conservatively", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  f.device([]);
  const stop = watchAudioOutputs(f.options);
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 0);
  f.media.dispatchEvent(new Event("devicechange"));
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 1);
  stop();
});
test("cleanup cancels pending probes and removes all reconnect listeners", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  let release!: (channels: number) => void;
  const stop = watchAudioOutputs({
    ...f.options,
    probe: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  t.mock.timers.tick(300);
  await settle();
  stop();
  release(4);
  await settle();
  assert.equal(f.changes, 0);
  f.media.dispatchEvent(new Event("devicechange"));
  f.context.dispatchEvent(new Event("sinkchange"));
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(f.changes, 0);
});

test("late channel availability is detected without a second device event", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(),
    stop = watchAudioOutputs(f.options);
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 0);
  f.capacity(4);
  t.mock.timers.tick(1000);
  await settle();
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 1);
  stop();
});
test("live destination changes are detected even if a fresh probe still reports the old channels", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(),
    context = Object.assign(f.context, { destination: { maxChannelCount: 2 } });
  const stop = watchAudioOutputs({
    ...f.options,
    context,
    reportedChannels: 2,
  });
  t.mock.timers.tick(300);
  await settle();
  context.destination.maxChannelCount = 4;
  t.mock.timers.tick(1000);
  await settle();
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 1);
  stop();
});
test("a destination that accepts fewer channels than its reported maximum does not cause a reconnect loop", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(),
    context = Object.assign(f.context, { destination: { maxChannelCount: 8 } });
  const stop = watchAudioOutputs({
    ...f.options,
    context,
    reportedChannels: 8,
  });
  t.mock.timers.tick(300);
  await settle();
  t.mock.timers.tick(1000);
  await settle();
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 0);
  stop();
});

test("a fresh suspended context reporting stereo cannot downgrade a live four-channel graph", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(),
    context = Object.assign(f.context, { destination: { maxChannelCount: 4 } });
  const stop = watchAudioOutputs({
    ...f.options,
    context,
    channels: 4,
    reportedChannels: 4,
  });
  t.mock.timers.tick(300);
  await settle();
  assert.equal(f.changes, 0);
  stop();
});
