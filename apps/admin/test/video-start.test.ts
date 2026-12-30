import { VideoStarts } from "../src/slides/video-start";
import test from "node:test";
import assert from "node:assert/strict";
test("scheduled playback cancels cleanly if another slide supersedes it", async () => {
  const { startOnCue } = await import("../src/slides/presentation-clock");
  const target = Date.now() + 30;
  let starts = 0;
  const cancel = startOnCue(
    () => target,
    () => starts++,
  );
  cancel();
  startOnCue(
    () => target,
    () => starts++,
  );
  assert.equal(starts, 0);
  await new Promise((resolve) => setTimeout(resolve, 70));
  assert.equal(starts, 1);
});

test("shared starts wait for the browser and assigned remote to decode the same cue", async () => {
  const { VideoStarts } = await import("../src/slides/video-start");
  const gate = new VideoStarts();
  const peer = {};
  const remove = gate.add(peer, () => true);
  const target = Date.now() + 100;
  let released = 0;
  gate.starts.add((_, at) => (released = at));
  gate.prepare(1, target);
  gate.expect(1, "browser");
  gate.decodedFrame(1);
  gate.ready(1, peer);
  gate.ready(2, "browser");
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(released, 0);
  gate.ready(1, "browser");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.ok(released >= target);
  remove();
  gate.cancel();
});
test("a slow screen cannot hold a cue indefinitely", async () => {
  const { VideoStarts, maxWait } = await import("../src/slides/video-start");
  const gate = new VideoStarts();
  const target = Date.now() - maxWait + 50;
  let released = 0;
  gate.starts.add((_, at) => (released = at));
  gate.prepare(2, target);
  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(released, target + maxWait);
  gate.cancel();
});

test("a release reaches scheduled players only once and cancelled videos stay stopped", async () => {
  const { VideoStarts } = await import("../src/slides/video-start");
  const gate = new VideoStarts(),
    played: number[] = [];
  const at = Date.now();
  const cancel = gate.when(3, at, () => played.push(0));
  cancel();
  gate.when(3, at, (t) => played.push(t));
  gate.release(3, at);
  gate.release(3, at + 10);
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.deepEqual(played, [at]);
});

test("native players arm immediately on release without starting on a provisional deadline", () => {
  const gate = new VideoStarts();
  const at = Date.now() + 300;
  const armed: number[] = [];
  const cancel = gate.when(
    7,
    at,
    () => assert.fail(),
    (t) => armed.push(t),
  );
  assert.deepEqual(armed, []);
  gate.release(8, at);
  gate.release(7, at + 50);
  assert.deepEqual(armed, [at + 50]);
  cancel();
});

test("native playback waits for readiness and the shared start and ignores events after disposal", async () => {
  const { playNative } = await import("../src/slides/native-video");
  const { videoStarts } = await import("../src/slides/video-start");
  const win = new EventTarget();
  const values = {
    window: win,
    innerWidth: 640,
    innerHeight: 360,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  const old = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis, values);
  try {
    const messages: Record<string, unknown>[] = [];
    const box = {
      closest: () => null,
      getBoundingClientRect: () => ({
        left: 0,
        top: 0,
        width: 640,
        height: 360,
      }),
    };
    const host = {
      closest: () => null,
      parentElement: box,
    } as unknown as HTMLElement;
    const at = Date.now() + 500;
    let muted = false;
    const player = playNative(
      {
        postMessage: async (m) => {
          messages.push(m);
          return true;
        },
      },
      host,
      { key: "a".repeat(32), ext: "mov" },
      { id: 17, target: at },
      () => muted,
      () => assert.fail(),
      () => assert.fail(),
      () => assert.fail(),
    );
    const emit = (event: string) =>
      win.dispatchEvent(
        new CustomEvent("epsilon-video", {
          detail: { token: messages[0]!.token, event },
        }),
      );
    videoStarts.release(17, at);
    assert.deepEqual(
      messages.map((m) => m.action),
      ["prepare", "layout"],
    );
    emit("ready");
    emit("ready");
    assert.equal(messages[2]?.at, at);
    assert.equal(messages[2]?.shared, true);
    assert.equal(messages[0]?.muted, false);
    assert.equal(messages[2]?.muted, false);
    muted = true;
    player.mute();
    assert.equal(messages[3]?.muted, true);
    muted = false;
    player.mute();
    assert.equal(messages[4]?.muted, false);
    const { videoControl } = await import("../src/slides/video-control");
    const acks: number[] = [];
    const prepared = (seq: number) => {
      acks.push(seq);
    };
    videoControl.prepared.add(prepared);
    videoControl.apply({
      id: 17,
      seconds: 21,
      at: Date.now(),
      playing: false,
      prepare: 91,
    });
    emit("seeked:90");
    await Promise.resolve();
    assert.deepEqual(acks, []);
    emit("seeked:91");
    await Promise.resolve();
    assert.deepEqual(acks, [91]);
    videoControl.prepared.delete(prepared);
    videoControl.apply({ id: 17, seconds: 21, at, playing: true, resume: 91 });
    assert.equal(messages[5]?.prepare, 91);
    assert.equal(messages[6]?.resume, true);
    assert.equal(messages[6]?.at, at);
    player.dispose();
    emit("ended");
    assert.deepEqual(
      messages.map((m) => m.action),
      [
        "prepare",
        "layout",
        "start",
        "mute",
        "mute",
        "transport",
        "transport",
        "stop",
      ],
    );
  } finally {
    for (const key of Object.keys(values)) {
      const d = Reflect.get(old, key);
      if (d) Object.defineProperty(globalThis, key, d);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});

test("Android video bridge is main-frame only and separates playback events from acknowledgements", async () => {
  const { detectPlatform } = await import("../src/platform");
  const port = Object.assign(new EventTarget(), {
    postMessage(message: string) {
      const { token, id, action } = JSON.parse(message);
      for (const data of [
        { event: "ready", token },
        { reply: id, value: action === "prepare" },
      ])
        port.dispatchEvent(
          new MessageEvent("message", { data: JSON.stringify(data) }),
        );
    },
  });
  const host = Object.assign(new EventTarget(), {
    navigator: {},
    epsilonVideoV1: port,
  }) as unknown as Window;
  assert.equal(detectPlatform(host).video, undefined);
  Object.assign(host, { top: host });
  const platform = detectPlatform(host);
  assert.equal(platform.host, "android");
  const events: unknown[] = [];
  host.addEventListener("epsilon-video", (e) =>
    events.push((e as CustomEvent).detail),
  );
  assert.equal(
    await platform.video?.postMessage({ action: "prepare", token: "test" }),
    true,
  );
  assert.deepEqual(events, [{ event: "ready", token: "test" }]);
  assert.equal(await platform.video?.postMessage({ action: "unknown" }), false);
});
