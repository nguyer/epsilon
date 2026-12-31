import { previewWavMix } from "../src/audio/usb-preview";
import type { AudioCommand } from "../src/platform";
import { afterCueFade } from "../src/audio/cue-fade";
import { chunkGuardFrames } from "../src/audio/chunk-playback";
import { DeviceAudioStore } from "../src/audio/device-store";
import { IDBFactory } from "fake-indexeddb";
import { AudioRangeCache, audioCache } from "../src/audio/range-cache";
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { RehearsalEngine, requestPlaybackSession } from "../src/audio/engine";
import { setAudioCacheUser } from "../src/audio/range-cache";
import type { Resource } from "@church/music-model";
import { ChartsPlayback } from "../src/musician/charts-playback";
let cacheTest = 0;
beforeEach(() => setAudioCacheUser(`engine-test-${++cacheTest}`));
function compressedResponse(input: unknown, init?: RequestInit) {
  const total = String(input).endsWith("/1") ? 5 : 10,
    range = new Headers(init?.headers).get("Range")!,
    match = /bytes=(\d+)-(\d+)/.exec(range)!;
  const start = Number(match[1]),
    end = Number(match[2]),
    data = new Uint8Array(end - start + 1);
  if (start === 0) data[0] = total;
  return new Response(data, {
    status: 206,
    headers: { "Content-Range": `bytes ${start}-${end}/${total}` },
  });
}
type FakeNode = {
  kind: string;
  connections: unknown[][];
  gain: {
    value: number;
    cancelScheduledValues: (time: number) => void;
    setTargetAtTime: (value: number) => void;
    setValueAtTime: (...args: number[]) => void;
    linearRampToValueAtTime: (...args: number[]) => void;
  };
  connect: (...args: unknown[]) => void;
  disconnect: () => void;
};
class FakeContext {
  currentTime = 10;
  state = "running";
  destination = {
    maxChannelCount: 4,
    channelCount: 2,
    channelInterpretation: "speakers",
  };
  nodes: FakeNode[] = [];
  node(kind: string): FakeNode {
    const node = {
      kind,
      connections: [] as unknown[][],
      gain: {
        value: 1,
        cancelScheduledValues: () => {},
        setTargetAtTime: (value: number) => {
          node.gain.value = value;
        },
        setValueAtTime: () => {},
        linearRampToValueAtTime: () => {},
      },
      connect: (...args: unknown[]) => {
        node.connections.push(args);
      },
      disconnect: (target?: unknown) => {
        node.connections = target
          ? node.connections.filter((connection) => connection[0] !== target)
          : [];
      },
    };
    this.nodes.push(node);
    return node;
  }
  analysers: {
    level: number;
    getFloatTimeDomainData: (samples: Float32Array) => void;
  }[] = [];
  createAnalyser() {
    const analyser = {
      ...this.node("analyser"),
      fftSize: 1024,
      level: 0,
      getFloatTimeDomainData(samples: Float32Array) {
        samples.fill(this.level);
      },
    };
    this.analysers.push(analyser);
    return analyser;
  }
  createChannelMerger(count: number) {
    return this.node("merger" + count);
  }
  createChannelSplitter(count: number) {
    return this.node("splitter" + count);
  }
  sources: {
    starts: number[][];
    stopped: boolean;
    onended: (() => void) | null;
    buffer: unknown;
    connect: () => void;
    disconnect: () => void;
    start: (...args: number[]) => void;
    stop: () => void;
  }[] = [];
  barrier: Promise<void> | undefined;
  createGain() {
    return this.node("gain");
  }
  oscillators: ReturnType<FakeContext["createOscillator"]>[] = [];
  createOscillator(): FakeNode & {
    frequency: { value: number };
    onended: (() => void) | null;
    start: (time: number) => void;
    stop: (time?: number) => void;
  } {
    const source = {
      ...this.node("oscillator"),
      frequency: { value: 0 },
      onended: null as (() => void) | null,
      start: () => {},
      stop: () => {},
    };
    this.oscillators.push(source);
    return source;
  }
  createBufferSource() {
    const source = {
      starts: [] as number[][],
      stopped: false,
      onended: null as (() => void) | null,
      buffer: null as unknown,
      connect: () => {},
      disconnect: () => {},
      start: (...args: number[]) => {
        source.starts.push(args);
      },
      stop: () => {
        source.stopped = true;
      },
    };
    this.sources.push(source);
    return source;
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    const samples = Array.from(
      { length: channels },
      () => new Float32Array(length),
    );
    return {
      duration: length / sampleRate,
      length,
      sampleRate,
      numberOfChannels: channels,
      getChannelData: (channel: number) => samples[channel],
    };
  }
  async decodeAudioData(data: ArrayBuffer) {
    const duration = new Uint8Array(data)[0];
    return { duration, length: duration * 48000, numberOfChannels: 1 };
  }
  async resume() {
    await this.barrier;
  }
  async close() {
    this.state = "closed";
  }
}
const resources = [10, 5].map((duration, index) => ({
  id: String(index),
  name: `Stem ${index}`,
  kind: "stem",
  mime: "audio/mpeg",
  bytes: duration,
})) as Resource[];
async function loaded() {
  mock.method(globalThis, "fetch", compressedResponse);
  const context = new FakeContext();
  const engine = new RehearsalEngine(context as unknown as AudioContext);
  await engine.load(resources, new AbortController().signal, () => {});
  return { engine, context };
}
test("stems share scheduled time and offset across pause, resume and seek", async () => {
  const { engine, context } = await loaded();
  try {
    await engine.play();
    assert.deepEqual(
      context.sources.map((s) => s.starts[0]),
      [
        [10.08, 0],
        [10.08, 0],
      ],
    );
    context.currentTime = 12.08;
    engine.pause();
    assert.ok(Math.abs(engine.position - 2) < 0.00001);
    assert.ok(context.sources.every((s) => s.stopped));
    context.currentTime = 20;
    await engine.play();
    assert.deepEqual(
      context.sources.slice(2).map((s) => s.starts[0]),
      [
        [20.08, 2],
        [20.08, 2],
      ],
    );
    await engine.seek(7);
    assert.equal(context.sources.length, 5); // The five-second stem is already over.
    assert.deepEqual(context.sources[4].starts[0], [20.08, 7]);
    engine.stop();
    assert.equal(engine.position, 0);
    assert.equal(engine.playing, false);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});
test("solo isolates selected tracks without modifying their faders or mutes", async () => {
  const { engine, context } = await loaded();
  const channels = context.nodes.filter(
    (node) =>
      node.kind === "gain" &&
      node.connections.some(
        ([target]) => (target as FakeNode)?.kind === "splitter2",
      ),
  );
  const faders = channels.map((gate) =>
    context.nodes.find((node) =>
      node.connections.some(([target]) => target === gate),
    )!,
  );
  const levels = () =>
    channels.map(({ gain }, index) => gain.value * faders[index].gain.value);
  try {
    engine.setTrack("0", 0.5, false);
    engine.setTrack("1", 0.75, false);
    engine.setSoloTracks(["0"]);
    assert.deepEqual(levels(), [0.5, 0]);
    engine.setTrack("1", 0.9, false);
    assert.deepEqual(levels(), [0.5, 0]);
    assert.equal(faders[1].gain.value, 0.9);
    engine.setSoloTracks(["0", "1"]);
    assert.deepEqual(levels(), [0.5, 0.9]);
    engine.setTrack("0", 0.5, true);
    engine.setSoloTracks([]);
    assert.deepEqual(levels(), [0, 0.9]);
    assert.equal(faders[0].gain.value, 0.5);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});
test("stop cancels a pending audio unlock and dispose releases the context", async () => {
  const { engine, context } = await loaded();
  try {
    let release!: () => void;
    context.barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = engine.play();
    engine.stop();
    release();
    await pending;
    assert.equal(context.sources.length, 0);
    assert.equal(engine.playing, false);
    engine.dispose();
    assert.equal(context.state, "closed");
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});
test("abort and unsupported files fail loading instead of allowing a partial rehearsal", async () => {
  const context = new FakeContext(),
    engine = new RehearsalEngine(context as unknown as AudioContext);
  try {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      engine.load(resources, controller.signal, () => {}),
      { name: "AbortError" },
    );
    mock.method(globalThis, "fetch", async () => new Response("bad audio"));
    mock.method(context, "decodeAudioData", async () => {
      throw new Error("unsupported");
    });
    await assert.rejects(
      engine.load(resources, new AbortController().signal, () => {}),
      /Cannot decode Stem 0/,
    );
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("mono routing uses only its assigned channel and stereo preserves its pair", async () => {
  const { engine, context } = await loaded();
  try {
    assert.equal(engine.outputChannels, 4);
    const merger = context.nodes.find((n) => n.kind === "merger4");
    const splitters = context.nodes.filter((n) => n.kind === "splitter2");
    assert.deepEqual(splitters[0].connections, [
      [merger, 0, 0],
      [merger, 1, 1],
    ]);
    engine.setRoute("0", { kind: "mono", channel: 2 });
    assert.deepEqual(splitters[0].connections, []);
    assert.ok(
      context.nodes.some(
        (n) =>
          n.kind === "gain" &&
          n.connections.some((c) => c[0] === merger && c[2] === 2),
      ),
    );
    engine.setRoute("0", { kind: "stereo", firstChannel: 2 });
    assert.deepEqual(splitters[0].connections, [
      [merger, 0, 2],
      [merger, 1, 3],
    ]);
    assert.throws(
      () => engine.setRoute("0", { kind: "mono", channel: 4 }),
      /not exposed/,
    );
    assert.deepEqual(splitters[0].connections, [
      [merger, 0, 2],
      [merger, 1, 3],
    ]);
    await engine.play();
    assert.throws(
      () => engine.setRoute("0", { kind: "mono", channel: 0 }),
      /Pause/,
    );
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});
test("stereo-only devices do not invent extra outputs", () => {
  const context = new FakeContext();
  context.destination.maxChannelCount = 2;
  const engine = new RehearsalEngine(context as unknown as AudioContext);
  try {
    assert.equal(engine.outputChannels, 2);
    assert.throws(
      () => engine.setRoute("0", { kind: "mono", channel: 2 }),
      /not exposed/,
    );
  } finally {
    engine.dispose();
  }
});

test("playback audio session is requested when supported and optional elsewhere", () => {
  const device = { audioSession: { type: "auto" } };
  requestPlaybackSession(device);
  assert.equal(device.audioSession.type, "playback");
  assert.doesNotThrow(() => requestPlaybackSession({}));
  assert.doesNotThrow(() =>
    requestPlaybackSession({
      get audioSession(): { type: string } {
        throw new Error("unsupported");
      },
    }),
  );
});
test("test tone uses one selected output and cannot run over stem playback", async () => {
  const { engine, context } = await loaded();
  try {
    await engine.testOutput(3);
    const merger = context.nodes.find((n) => n.kind === "merger4");
    assert.ok(
      context.nodes.some(
        (n) =>
          n.kind === "gain" &&
          n.connections.some((c) => c[0] === merger && c[2] === 3),
      ),
    );
    assert.equal(context.oscillators[0].frequency.value, 440);
    await engine.play();
    await assert.rejects(engine.testOutput(0), /Stop playback/);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("invalid mix snapshots stop playback and leave routing unchanged; valid snapshots apply while stopped", async () => {
  mock.method(globalThis, "fetch", compressedResponse);
  const context = new FakeContext(),
    engine = new RehearsalEngine(context as unknown as AudioContext);
  const id = "00000000-0000-4000-8000-000000000001";
  try {
    await engine.load(
      [{ ...resources[0], id }],
      new AbortController().signal,
      () => {},
    );
    const splitter = context.nodes.find((n) => n.kind === "splitter2")!;
    const original = [...splitter.connections];
    await engine.play();
    assert.throws(
      () =>
        engine.applyMix({
          master: 0.2,
          tracks: {
            [id]: {
              volume: 0.4,
              muted: true,
              route: { kind: "mono", channel: 4 },
            },
          },
        }),
      /unavailable output/,
    );
    assert.equal(engine.playing, false);
    assert.deepEqual(splitter.connections, original);
    assert.throws(
      () => engine.applyMix({ master: 0.2, tracks: {} }),
      /stem list has changed/,
    );
    engine.applyMix({
      master: 0.2,
      tracks: {
        [id]: { volume: 0.4, muted: true, route: { kind: "mono", channel: 3 } },
      },
    });
    assert.equal(engine.position, 0);
    assert.equal(engine.playing, false);
    assert.deepEqual(splitter.connections, []);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

function virtualWav(duration = 8000, sampleRate = 8000) {
  const bytes = 44 + duration * sampleRate * 2,
    header = new Uint8Array(44),
    view = new DataView(header.buffer);
  const text = (offset: number, value: string) =>
    Array.from(value).forEach((c, i) =>
      view.setUint8(offset + i, c.charCodeAt(0)),
    );
  text(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, bytes - 44, true);
  let downloaded = 0;
  const ranges: { id: string; start: number; end: number }[] = [];
  const fetcher = async (input: unknown, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("Range");
    assert.ok(range, "Streaming never requests a full WAV");
    const match = /bytes=(\d+)-(\d+)/.exec(range)!;
    const start = Number(match[1]),
      end = Number(match[2]);
    ranges.push({ id: String(input), start, end });
    downloaded += end - start + 1;
    const data = new Uint8Array(end - start + 1);
    for (let i = 0; i < data.length; i++)
      data[i] = start + i < 44 ? header[start + i] : (start + i) % 256;
    return new Response(data, {
      status: 206,
      headers: { "Content-Range": `bytes ${start}-${end}/${bytes}` },
    });
  };
  return {
    bytes,
    fetcher,
    ranges,
    get downloaded() {
      return downloaded;
    },
  };
}
test("PCM WAV pads start from a bounded decoded window and retain that window for replay", async () => {
  const wav = virtualWav(120),
    context = new FakeContext(),
    engine = new RehearsalEngine(context as unknown as AudioContext);
  mock.method(globalThis, "fetch", wav.fetcher);
  try {
    await engine.load(
      [
        {
          ...resources[0],
          id: "long-pad",
          mime: "audio/wav",
          name: "Pad.wav",
          bytes: wav.bytes,
        },
      ],
      new AbortController().signal,
      () => {},
      { priority: "background" },
    );
    assert.equal(engine.streaming, true);
    assert.ok(wav.downloaded < wav.bytes);
    const fetched = wav.ranges.length;
    await engine.play({ seconds: 0, eased: false });
    assert.equal(engine.bufferedUntil, 4);
    assert.equal(wav.ranges.length, fetched);
    const initial = context.sources[0].buffer;
    engine.stop();
    await engine.play({ seconds: 0, eased: false });
    assert.equal(context.sources[2].buffer, initial);
    assert.equal(wav.ranges.length, fetched);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("streamed WAV pads overlap matching wrap samples and crossfade beyond a chunk boundary", async (test) => {
  const wav = virtualWav(6.375),
    context = new FakeContext(),
    outgoing = new RehearsalEngine(context as unknown as AudioContext),
    incoming = new RehearsalEngine(context as unknown as AudioContext);
  const tracks = [
    {
      ...resources[0],
      id: "wrapped-pad",
      mime: "audio/wav",
      name: "Pad.wav",
      bytes: wav.bytes,
    },
  ];
  let tick = () => {};
  mock.method(globalThis, "setInterval", (callback: () => void) => {
    tick = callback;
    return {} as any;
  });
  const savedCache = new AudioRangeCache(
    new DeviceAudioStore(new IDBFactory()),
  );
  savedCache.setUser("saved-loop-pad");
  mock.method(audioCache, "range", savedCache.range.bind(savedCache));
  let offline = false;
  mock.method(globalThis, "fetch", (input: unknown, init?: RequestInit) => {
    assert.equal(
      offline,
      false,
      "Offline pad streaming must never request audio from the server",
    );
    return wav.fetcher(input, init);
  });
  try {
    const signal = new AbortController().signal;
    await savedCache.save(tracks, signal, () => {});
    offline = true;
    await outgoing.load(tracks, signal, () => {}, { cacheOnly: true });
    await incoming.load(tracks, signal, () => {}, { cacheOnly: true });
    let startedAt = 0;
    await outgoing.play({
      seconds: 0,
      eased: false,
      started: (when) => {
        startedAt = when;
      },
    });
    assert.ok(outgoing.bufferedUntil < outgoing.duration);
    tick();
    for (let n = 0; n < 200 && outgoing.bufferedUntil < 18; n++)
      await new Promise((resolve) => setTimeout(resolve, 1));
    assert.ok(
      outgoing.bufferedUntil >= 18,
      "Playback prepares across subsequent repeat boundaries",
    );
    const guard = chunkGuardFrames(8000);
    const tail = context.sources[3];
    const head = context.sources[4];
    const frames = wav.bytes / 2 - 22;
    const before = (tail.buffer as AudioBuffer).getChannelData(0);
    const after = (head.buffer as AudioBuffer).getChannelData(0);
    assert.deepEqual(before.slice(-guard * 2), after.slice(0, guard * 2));
    assert.ok(
      Math.abs(head.starts[0][0] - (startedAt + frames / 8000 - guard / 8000)) <
        1e-9,
    );
    context.currentTime = startedAt + outgoing.duration + 0.5;
    tail.onended?.();
    assert.equal(outgoing.playing, true);
    assert.ok(Math.abs(outgoing.position - 0.5) < 1e-9);

    test.mock.timers.enable({ apis: ["setTimeout"] });
    const released = test.mock.fn();
    const cue = context.nodes.filter((node) =>
      node.connections.some(([target]) => target === context.destination),
    );
    const outgoingRamp = test.mock.method(
      cue[0].gain,
      "linearRampToValueAtTime",
    );
    const incomingRamp = test.mock.method(
      cue[1].gain,
      "linearRampToValueAtTime",
    );
    let crossfade = 0;
    await incoming.play({
      seconds: 1,
      eased: true,
      hasOutgoingPad: () => outgoing.playing,
      started: (when) => {
        crossfade = when;
        outgoing.releaseLoop(1, true, released, when);
      },
    });
    assert.deepEqual(outgoingRamp.mock.calls.at(-1)?.arguments, [
      0,
      crossfade + 1,
    ]);
    assert.deepEqual(incomingRamp.mock.calls.at(-1)?.arguments, [
      1,
      crossfade + 1,
    ]);
    head.onended?.();
    context.currentTime = crossfade + 0.5;
    test.mock.timers.tick(500);
    assert.equal(released.mock.callCount(), 0);
    context.currentTime = crossfade + 1.03;
    test.mock.timers.tick(800);
    assert.equal(released.mock.callCount(), 1);
    assert.equal(outgoing.playing, false);
    assert.equal(incoming.playing, true);
  } finally {
    outgoing.dispose();
    incoming.dispose();
    mock.restoreAll();
  }
});

test("arrangements over 1.2 GB use bounded range reads and a shared gapless chunk timeline, including seeks", async () => {
  const wav = virtualWav(),
    context = new FakeContext(),
    engine = new RehearsalEngine(context as unknown as AudioContext);
  let tick = () => {};
  mock.method(globalThis, "setInterval", (callback: () => void) => {
    tick = callback;
    return {} as any;
  });
  mock.method(globalThis, "fetch", wav.fetcher);
  const large = Array.from({ length: 10 }, (_, i) => ({
    ...resources[0],
    id: String(i),
    mime: "audio/wav",
    name: `Stem ${i}.wav`,
    bytes: wav.bytes,
  }));
  assert.ok(large.reduce((sum, r) => sum + r.bytes, 0) > 1.2e9);
  try {
    await engine.load(large, new AbortController().signal, () => {});
    assert.equal(engine.streaming, true);
    assert.equal(engine.duration, 8000);
    assert.ok(
      wav.downloaded < 16 * 1024 * 1024,
      "Loading prepares only a bounded starting window",
    );
    const preparedBytes = wav.downloaded;
    await engine.play();
    assert.equal(engine.bufferedUntil, 20);
    assert.ok(
      wav.downloaded === preparedBytes,
      "Play uses already prepared audio without network requests",
    );
    for (let chunk = 0; chunk < 10; chunk++) {
      const starts = context.sources
        .slice(chunk * 10, chunk * 10 + 10)
        .map((source) => source.starts[0]);
      assert.ok(
        starts.every(
          (start) =>
            Math.abs(
              start[0] -
                (10.15 +
                  chunk * 2 -
                  (chunk === 0 ? 0 : chunkGuardFrames(8000) / 8000)),
            ) < 1e-9 && start.length === 1,
        ),
      );
    }
    const firstBuffer = context.sources[0].buffer as {
      length: number;
      getChannelData: (c: number) => Float32Array;
    };
    const secondBuffer = context.sources[10].buffer as {
      length: number;
      getChannelData: (c: number) => Float32Array;
    };
    const guard = chunkGuardFrames(8000);
    assert.equal(firstBuffer.length, 16000 + guard);
    assert.equal(secondBuffer.length, 16000 + guard * 2);
    assert.equal(
      firstBuffer.getChannelData(0)[16000],
      secondBuffer.getChannelData(0)[guard],
      "Guard samples match the next chunk's first played frame",
    );
    assert.equal(
      firstBuffer.getChannelData(0)[15999],
      secondBuffer.getChannelData(0)[guard - 1],
    );
    context.currentTime = 12.4;
    context.sources.slice(0, 10).forEach((source) => source.onended?.());
    tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(engine.bufferedUntil, 22);
    const before = context.sources.length;
    await engine.seek(5000);
    assert.ok(
      context.sources
        .slice(before)
        .slice(0, 10)
        .every(
          (source) =>
            Math.abs(source.starts[0][0] - (12.55 - guard / 8000)) < 1e-9,
        ),
    );
    assert.ok(
      wav.ranges.some(
        (range) =>
          range.start <= 44 + (5000 * 8000 - 32) * 2 &&
          range.end >= 44 + (5000 * 8000 - 32) * 2,
      ),
    );
    assert.ok(
      wav.downloaded < 32 * 1024 * 1024,
      "A long seek does not read intervening audio",
    );
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});
test("streaming underruns stop all stems together and preserve position for a buffered retry", async () => {
  const wav = virtualWav(100),
    context = new FakeContext(),
    engine = new RehearsalEngine(context as unknown as AudioContext);
  let tick = () => {};
  mock.method(globalThis, "setInterval", (callback: () => void) => {
    tick = callback;
    return {} as any;
  });
  mock.method(globalThis, "fetch", wav.fetcher);
  try {
    await engine.load(
      [0, 1].map((id) => ({
        ...resources[0],
        id: String(id),
        name: "Track.wav",
        mime: "audio/wav",
        bytes: wav.bytes,
      })),
      new AbortController().signal,
      () => {},
    );
    await engine.play();
    context.currentTime = 30.2;
    tick();
    assert.equal(engine.playing, false);
    assert.ok(context.sources.every((source) => source.stopped));
    assert.match(engine.runtimeError, /buffer ran out/);
    const position = engine.position;
    await engine.play();
    assert.equal(engine.runtimeError, "");
    assert.ok(engine.playing);
    assert.ok(engine.bufferedUntil > position);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});
test("stopping a pending stream start aborts range reads and cannot restart playback", async () => {
  const wav = virtualWav(5000),
    context = new FakeContext(),
    engine = new RehearsalEngine(context as unknown as AudioContext);
  let hold = false;
  let pendingSignal: AbortSignal | undefined;
  mock.method(
    globalThis,
    "fetch",
    async (input: unknown, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("Range")!;
      if (hold && Number(/bytes=(\d+)/.exec(range)![1]) >= 44) {
        pendingSignal = init!.signal!;
        await new Promise((_, reject) =>
          pendingSignal!.addEventListener(
            "abort",
            () => reject(pendingSignal!.reason),
            { once: true },
          ),
        );
      }
      return wav.fetcher(input, init);
    },
  );
  try {
    await engine.load(
      [
        {
          ...resources[0],
          name: "Track.wav",
          mime: "audio/wav",
          bytes: wav.bytes,
        },
      ],
      new AbortController().signal,
      () => {},
    );
    await engine.seek(4000);
    hold = true;
    const starting = engine.play();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(engine.buffering);
    engine.stop();
    await starting;
    assert.ok(pendingSignal!.aborted);
    assert.equal(engine.playing, false);
    assert.equal(context.sources.length, 0);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("fully saved WAVs prepare a short startup runway, reuse decoded chunks and continue filling on the shared clock", async () => {
  const wav = virtualWav(30),
    context = new FakeContext();
  const tracks = [0, 1].map((id) => ({
    ...resources[0],
    id: `saved-${id}`,
    name: "Saved.wav",
    mime: "audio/wav",
    bytes: wav.bytes,
  }));
  const savedCache = new AudioRangeCache(
    new DeviceAudioStore(new IDBFactory()),
  );
  savedCache.setUser("saved-test");
  mock.method(audioCache, "status", () => savedCache.status());
  mock.method(audioCache, "range", savedCache.range.bind(savedCache));
  mock.method(globalThis, "fetch", wav.fetcher);
  let tick = () => {};
  mock.method(globalThis, "setInterval", (callback: () => void) => {
    tick = callback;
    return {} as any;
  });
  const first = new RehearsalEngine(context as unknown as AudioContext);
  const secondContext = new FakeContext(),
    second = new RehearsalEngine(secondContext as unknown as AudioContext);
  try {
    await savedCache.save(tracks, new AbortController().signal, () => {});
    const downloads = wav.ranges.length;
    await first.load(tracks, new AbortController().signal, () => {});
    await first.play();
    assert.equal(
      first.bufferedUntil,
      4,
      "Local playback prepares four seconds instead of twenty",
    );
    assert.equal(context.sources.length, 4);
    const original = context.sources[0].buffer;
    first.dispose();
    await second.load(tracks, new AbortController().signal, () => {});
    await second.play();
    assert.equal(
      secondContext.sources[0].buffer,
      original,
      "Reopening reuses decoded audio buffers",
    );
    tick();
    for (let n = 0; n < 50 && second.bufferedUntil === 4; n++)
      await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(
      second.bufferedUntil,
      6,
      "The normal larger runway fills during playback",
    );
    assert.equal(
      wav.ranges.length,
      downloads,
      "Saved audio does not require another download",
    );
    assert.ok(
      secondContext.sources
        .slice(-2)
        .every(
          (source) =>
            Math.abs(
              source.starts[0][0] - (14.15 - chunkGuardFrames(8000) / 8000),
            ) < 1e-9,
        ),
    );
  } finally {
    first.dispose();
    second.dispose();
    mock.restoreAll();
  }
});

test("shared arrangement gain composes with personal master volume without changing stem mixes or timing", async () => {
  const { engine, context } = await loaded();
  const master = context.nodes.find((node) => node.kind === "gain")!;
  const values: number[] = [];
  master.gain.setTargetAtTime = ((value: number) => {
    values.push(value);
  }) as () => void;
  try {
    engine.setMaster(0.4);
    engine.setArrangementLevel(-6);
    assert.ok(Math.abs(values.at(-1)! - 0.4 * Math.pow(10, -6 / 20)) < 1e-12);
    engine.setMaster(0.2);
    assert.ok(Math.abs(values.at(-1)! - 0.2 * Math.pow(10, -6 / 20)) < 1e-12);
    engine.setArrangementLevel(0);
    assert.equal(values.at(-1), 0.2);
    assert.throws(() => engine.setArrangementLevel(13), /between/);
    assert.throws(() => engine.setArrangementLevel(NaN), /between/);
    await engine.play();
    assert.ok(context.sources.every((source) => source.starts[0][0] === 10.08));
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("dB fader boost reaches stem and master gains without clamping at unity; mute and shared level still apply", async () => {
  const { engine, context } = await loaded();
  const master = context.nodes.find((node) => node.kind === "gain")!;
  const gate = context.nodes.find(
    (node) =>
      node.kind === "gain" &&
      node.connections.some(
        (connection) => (connection[0] as FakeNode)?.kind === "splitter2",
      ),
  )!;
  const stem = context.nodes.find((node) =>
    node.connections.some(([target]) => target === gate),
  )!;
  let masterGain = 0,
    stemGain = 0;
  master.gain.setTargetAtTime = ((value: number) => {
    masterGain = value;
  }) as () => void;
  stem.gain.setTargetAtTime = ((value: number) => {
    stemGain = value;
  }) as () => void;
  try {
    const boost = Math.pow(10, 3 / 20);
    engine.setTrack("0", boost, false);
    engine.setMaster(boost);
    assert.equal(stemGain, boost);
    assert.equal(masterGain, boost);
    engine.setArrangementLevel(-6);
    assert.ok(Math.abs(masterGain - boost * Math.pow(10, -6 / 20)) < 1e-12);
    engine.setTrack("0", boost, true);
    assert.equal(stemGain, boost);
    assert.equal(gate.gain.value, 0);
    engine.setMaster(0);
    assert.equal(masterGain, 0);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("live meters preserve audio routing, read separate stereo/output channels, and release their branches when hidden", async () => {
  const { engine, context } = await loaded();
  const master = context.nodes.find((node) => node.kind === "gain")!;
  const gate = context.nodes.find(
    (node) =>
      node.kind === "gain" &&
      node.connections.some(
        (connection) => (connection[0] as FakeNode)?.kind === "splitter2",
      ),
  )!;
  const stem = context.nodes.find((node) =>
    node.connections.some(([target]) => target === gate),
  )!;
  const gateConnections = [...gate.connections];
  const masterConnections = [...master.connections],
    stemConnections = [...stem.connections];
  try {
    assert.equal(context.analysers.length, 0);
    engine.setMetering(true);
    assert.equal(context.analysers.length, 8); // Two channels per stem, four master outputs.
    assert.deepEqual(gate.connections, gateConnections);
    assert.equal(stem.connections[0][0], gate);
    const tap = stem.connections[1][0] as FakeNode;
    assert.equal(tap.connections[0][0], context.analysers[0]);
    engine.setMetering(true);
    assert.equal(context.analysers.length, 8);
    context.analysers[0].level = 0.7;
    context.analysers[1].level = -0.7;
    context.analysers[7].level = 1.25;
    assert.equal(engine.meterPeak("0"), 0);
    await engine.play();
    assert.ok(Math.abs(engine.meterPeak("0") - 0.7) < 1e-6);
    assert.equal(engine.meterPeak(), 1.25);
    engine.setTrack("0", 1, true);
    assert.equal(engine.isTrackMuted("0"), true);
    assert.equal(gate.gain.value, 0);
    assert.ok(Math.abs(engine.meterPeak("0") - 0.7) < 1e-6);
    engine.setTrack("0", 1, false);
    engine.setSoloTracks(["1"]);
    assert.equal(engine.isTrackMuted("0"), true);
    assert.equal(engine.isTrackMuted("1"), false);
    assert.equal(gate.gain.value, 0);
    assert.ok(Math.abs(engine.meterPeak("0") - 0.7) < 1e-6);
    engine.setSoloTracks([]);
    assert.equal(engine.isTrackMuted("0"), false);
    assert.equal(gate.gain.value, 1);
    engine.pause();
    assert.equal(engine.meterPeak(), 0);
    engine.setMetering(false);
    assert.deepEqual(master.connections, masterConnections);
    assert.deepEqual(stem.connections, stemConnections);
    assert.equal(engine.meterPeak("0"), 0);
    engine.setMetering(true);
    engine.dispose();
    assert.ok(
      context.nodes
        .filter((node) => node.kind === "analyser")
        .every((node) => node.connections.length === 0),
    );
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("stereo fallback rewires the actual audio bus to saved mono outputs when USB channels appear, and restores again after unplug/replug", async () => {
  mock.method(globalThis, "fetch", compressedResponse);
  const context = new FakeContext();
  context.destination.maxChannelCount = 2;
  const engine = new RehearsalEngine(context as unknown as AudioContext);
  try {
    await engine.load(resources, new AbortController().signal, () => {});
    engine.setPreferredRoute("0", { kind: "mono", channel: 2 });
    engine.setPreferredRoute("1", { kind: "mono", channel: 3 });
    await engine.seek(3);
    const oldMerger = context.nodes.find((node) => node.kind === "merger2")!;
    context.destination.maxChannelCount = 4;
    assert.equal(engine.refreshOutputChannels(), true);
    const merger = context.nodes
      .filter((node) => node.kind === "merger4")
      .at(-1)!;
    assert.equal(context.destination.channelCount, 4);
    assert.equal(engine.outputChannels, 4);
    assert.equal(engine.position, 3);
    assert.equal(engine.playing, false);
    assert.equal(oldMerger.connections.length, 0);
    assert.ok(
      context.nodes.some(
        (node) =>
          node.kind === "gain" &&
          node.connections.some((c) => c[0] === merger && c[2] === 2),
      ),
    );
    assert.ok(
      context.nodes.some(
        (node) =>
          node.kind === "gain" &&
          node.connections.some((c) => c[0] === merger && c[2] === 3),
      ),
    );
    assert.ok(
      context.nodes
        .filter((node) => node.kind === "splitter2")
        .every((node) => !node.connections.some((c) => c[0] === merger)),
    );
    context.destination.maxChannelCount = 2;
    engine.refreshOutputChannels();
    assert.equal(engine.outputChannels, 2);
    context.destination.maxChannelCount = 4;
    engine.refreshOutputChannels();
    const restored = context.nodes
      .filter((node) => node.kind === "merger4")
      .at(-1)!;
    assert.ok(
      context.nodes.some(
        (node) =>
          node.kind === "gain" &&
          node.connections.some((c) => c[0] === restored && c[2] === 3),
      ),
    );
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});
test("channels exposed only after audio resume are wired before the first stem starts", async () => {
  mock.method(globalThis, "fetch", compressedResponse);
  const context = new FakeContext();
  context.destination.maxChannelCount = 2;
  const engine = new RehearsalEngine(context as unknown as AudioContext);
  try {
    await engine.load(resources, new AbortController().signal, () => {});
    engine.setPreferredRoute("0", { kind: "mono", channel: 2 });
    mock.method(context, "resume", async () => {
      context.destination.maxChannelCount = 4;
    });
    await engine.play();
    assert.equal(engine.outputChannels, 4);
    assert.equal(context.destination.channelCount, 4);
    const merger = context.nodes.find((node) => node.kind === "merger4")!;
    assert.ok(
      context.nodes.some(
        (node) =>
          node.kind === "gain" &&
          node.connections.some((c) => c[0] === merger && c[2] === 2),
      ),
    );
    assert.ok(context.sources.every((source) => source.starts[0][0] === 10.08));
    assert.equal(engine.playing, true);
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("mixed compressed/WAV stems do not restart compressed audio at chunk boundaries and release overlap gains on pause", async () => {
  const wav = virtualWav(30),
    context = new FakeContext(),
    engine = new RehearsalEngine(context as unknown as AudioContext);
  let tick = () => {};
  mock.method(globalThis, "setInterval", (callback: () => void) => {
    tick = callback;
    return {} as any;
  });
  mock.method(globalThis, "fetch", (input: unknown, init?: RequestInit) =>
    String(input).endsWith("/1")
      ? compressedResponse(input, init)
      : wav.fetcher(input, init),
  );
  try {
    await engine.load(
      [
        {
          ...resources[0],
          id: "wav",
          name: "Stem.wav",
          mime: "audio/wav",
          bytes: wav.bytes,
        },
        resources[1],
      ],
      new AbortController().signal,
      () => {},
    );
    const nodesBeforePlayback = context.nodes.length;
    await engine.play();
    const compressed = () =>
      context.sources.filter(
        (source) => (source.buffer as { duration: number }).duration === 5,
      );
    assert.equal(compressed().length, 1);
    assert.equal(compressed()[0].starts[0][0], 10.15);
    context.currentTime = 12.4;
    tick();
    for (let n = 0; n < 50 && engine.bufferedUntil === 20; n++)
      await new Promise((resolve) => setTimeout(resolve, 1));
    assert.equal(engine.bufferedUntil, 22);
    assert.equal(
      compressed().length,
      1,
      "Buffered stems play as one continuous source even when other stems stream",
    );
    const envelopes = context.nodes
      .slice(nodesBeforePlayback)
      .filter(
        (node) =>
          node.kind === "gain" &&
          node.connections.length === 1 &&
          node.connections.some(
            ([target]) => (target as FakeNode)?.kind === "gain",
          ),
      );
    assert.ok(envelopes.length > 1);
    engine.pause();
    assert.ok(envelopes.every((node) => node.connections.length === 0));
    assert.ok(context.sources.every((source) => source.stopped));
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("Charts keeps one outgoing song playing while the next starts on the shared outputs", async () => {
  const descriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "AudioContext",
  );
  Object.defineProperty(globalThis, "AudioContext", {
    configurable: true,
    value: FakeContext,
  });
  mock.method(globalThis, "fetch", compressedResponse);
  const playback = new ChartsPlayback();
  const first = {
    serviceId: "service",
    itemId: "first",
    title: "First song",
    arrangementId: "one",
    trackId: "multitrack:C",
    musicalKey: "C",
  };
  const second = { ...first, itemId: "second", title: "Second song" };
  const third = { ...first, itemId: "third", title: "Third song" };
  const one = playback.createPlayer();
  const context = one.outputContext as unknown as FakeContext;
  let two: RehearsalEngine | undefined;
  try {
    playback.select(first);
    await one.load(resources, new AbortController().signal, () => {});
    playback.trackPrepared(one, first);
    await one.play();
    context.currentTime += 0.1;
    const position = one.position;
    assert.ok(position > 0);
    assert.equal(playback.snapshot(), null);
    assert.equal(
      playback.previousControls(first.serviceId, first.itemId, first.itemId),
      undefined,
    );
    const incoming = playback.previousControls(
      first.serviceId,
      second.itemId,
      first.itemId,
    );
    assert.equal(incoming?.title, first.title);
    assert.equal(playback.selectedPlayer(), one);
    assert.equal(playback.trackTime()?.status, "playing");
    playback.select(second);
    assert.equal(playback.trackTime()?.itemId, "first");
    assert.equal(
      playback.trackTime()?.position,
      Math.round(one.timelinePosition * 1000),
    );
    assert.equal(
      playback.previousControls(first.serviceId, second.itemId, second.itemId)
        ?.title,
      first.title,
    );
    assert.equal(
      playback.previousControls(first.serviceId, first.itemId, second.itemId),
      undefined,
    );
    assert.equal(
      playback.playingItem(first.serviceId, first.itemId)?.player,
      one,
    );
    playback.select(first);
    assert.equal(playback.snapshot(), null);
    assert.equal(one.position, position);
    assert.equal(one.playing, true);
    playback.select(second);
    assert.deepEqual(playback.snapshot(), first);
    assert.equal(one.playing, true);
    two = playback.createPlayer();
    assert.equal(two.outputContext, one.outputContext);
    await two.load(resources, new AbortController().signal, () => {});
    assert.equal(two.playing, false);
    await two.play();
    assert.equal(one.playing && two.playing, true);
    playback.trackPrepared(two, second);
    playback.select(first);
    assert.deepEqual(playback.snapshot(), second);
    assert.ok(one.playing && two.playing);
    playback.select(second);
    assert.deepEqual(playback.snapshot(), first);
    const fadeFirst = mock.method(one, "fadeAndStop", () => {});
    const fadeSecond = mock.method(two, "fadeAndStop", () => {});
    playback.fadeAll(4, true);
    for (const fade of [fadeFirst, fadeSecond])
      assert.deepEqual(
        fade.mock.calls.map((call) => call.arguments),
        [[4, true]],
      );
    context.sources[0].onended?.();
    playback.collectTail();
    assert.equal(playback.snapshot(), null);
    assert.equal(two.playing, true);
    assert.equal(context.state, "running");
    const stopIncoming = playback.previousControls(
      second.serviceId,
      third.itemId,
      second.itemId,
    );
    playback.select(third);
    one.dispose();
    assert.equal(playback.trackTime()?.itemId, "second");
    assert.deepEqual(playback.snapshot(), second);
    stopIncoming?.stop();
    assert.equal(playback.trackTime()?.status, "stopped");
    await two.seek(0.25);
    assert.equal(playback.trackTime()?.status, "paused");
    assert.equal(playback.trackTime()?.position, 250);
    assert.equal(two.playing, false);
    assert.equal(playback.snapshot(), null);
    two.dispose();
    assert.equal(context.state, "closed");
  } finally {
    playback.select(null);
    one.dispose();
    two?.dispose();
    mock.restoreAll();
    if (descriptor)
      Object.defineProperty(globalThis, "AudioContext", descriptor);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  }
});

test("cue fades keep the output silent through teardown and restore gain on play", async (test) => {
  const { engine, context } = await loaded();
  try {
    const output = context.nodes.find((node) =>
      node.connections.some(([target]) => target === context.destination),
    )!;
    const setGain = test.mock.method(output.gain, "setValueAtTime");
    const rampGain = test.mock.method(output.gain, "linearRampToValueAtTime");
    await engine.play();
    assert.equal(engine.fadeForCue(1), 11);
    assert.equal(output.connections[0][0], context.destination);
    assert.deepEqual(
      rampGain.mock.calls.map(({ arguments: args }) => args),
      [[0, 11]],
    );
    setGain.mock.resetCalls();
    context.currentTime = 11.03;
    engine.stop();
    assert.equal(setGain.mock.callCount(), 0);
    await engine.play();
    assert.deepEqual(
      setGain.mock.calls.map(({ arguments: args }) => args),
      [[1, 11.03]],
    );
  } finally {
    engine.dispose();
    mock.restoreAll();
  }
});

test("cue fade completion follows the audio clock and can be cancelled", (test) => {
  test.mock.timers.enable({ apis: ["setTimeout"] });
  const clock = { currentTime: 10 };
  const finish = test.mock.fn();
  afterCueFade(clock, 11, finish);
  clock.currentTime = 10.98;
  test.mock.timers.tick(1025);
  assert.equal(finish.mock.callCount(), 0);
  clock.currentTime = 11;
  test.mock.timers.tick(50);
  assert.equal(finish.mock.callCount(), 0);
  clock.currentTime = 11.03;
  test.mock.timers.tick(50);
  assert.equal(finish.mock.callCount(), 1);
  const cancel = afterCueFade(clock, 12, finish);
  cancel();
  clock.currentTime = 13;
  test.mock.timers.tick(1500);
  assert.equal(finish.mock.callCount(), 1);
});

test("a default route can move an already-playing stem without restarting playback", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => compressedResponse(input, init);
  const context = new FakeContext();
  const engine = new RehearsalEngine(context as unknown as AudioContext);
  try {
    await engine.load(
      [
        {
          id: "1",
          name: "Test.mp3",
          kind: "stem",
          mime: "audio/mpeg",
          bytes: 5,
        },
      ],
      new AbortController().signal,
      () => {},
    );
    await engine.play();
    const source = context.sources[0];
    engine.updateDefaultRoute("1", { kind: "mono", channel: 2 });
    assert.equal(engine.playing, true);
    assert.equal(context.sources.length, 1);
    assert.equal(context.sources[0], source);
    assert.ok(
      context.nodes.some((node) =>
        node.connections.some(
          ([target, , channel]) =>
            (target as FakeNode).kind === "merger4" && channel === 2,
        ),
      ),
    );
  } finally {
    engine.dispose();
    globalThis.fetch = original;
  }
});

test("USB WAV preview uses preferred hardware outputs and sends only audible stems before starting", async () => {
  const wav = virtualWav(600);
  const context = new FakeContext();
  context.destination.maxChannelCount = 2;
  const engine = new RehearsalEngine(context as unknown as AudioContext);
  mock.method(globalThis, "fetch", wav.fetcher);
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "OfflineAudioContext",
  );
  class Offline extends FakeContext {
    constructor(
      private inputs: number,
      private frames: number,
      private rate: number,
    ) {
      super();
    }
    async startRendering() {
      return this.createBuffer(this.inputs, this.frames, this.rate);
    }
  }
  Object.defineProperty(globalThis, "OfflineAudioContext", {
    value: Offline,
    configurable: true,
  });
  try {
    await engine.load(
      resources.map((r) => ({ ...r, mime: "audio/wav", bytes: wav.bytes })),
      new AbortController().signal,
      () => {},
    );
    await engine.seek(5);
    engine.setMaster(0.5);
    engine.setTrack("0", 0.5, false);
    engine.setPreferredRoute("0", { kind: "mono", channel: 3 });
    engine.setSoloTracks(["0"]);
    const commands: AudioCommand[] = [];
    const bridge = {
      postMessage: async (message: AudioCommand) => {
        commands.push(message);
      },
    };
    const usb = { id: "interface", rate: 48000, channels: 4 };
    await assert.rejects(
      previewWavMix(
        bridge,
        { ...usb, channels: 2 },
        engine,
        new AbortController().signal,
      ),
      /Invalid USB route/,
    );
    assert.equal(commands.length, 0);
    await previewWavMix(bridge, usb, engine, new AbortController().signal);
    assert.equal(commands.length, 2);
    const [mix, preview] = commands;
    assert.ok(mix.action === "mix");
    assert.equal(mix.first, 3);
    assert.equal(mix.width, 1);
    assert.equal(mix.gain, 0.25);
    assert.equal(Buffer.from(mix.pcm, "base64").length, 3 * 48000 * 2);
    assert.deepEqual(preview, {
      action: "preview",
      session: mix.session,
      device: usb.id,
    });
    assert.equal(engine.position, 5);
    engine.setSoloTracks([]);
    engine.setTrack("0", 1, true);
    assert.deepEqual(
      engine.previewSnapshot().stems.map((s) => s.resource.id),
      ["1"],
    );
    const controller = new AbortController();
    await assert.rejects(
      previewWavMix(
        {
          postMessage: async (message) => {
            assert.equal(message.action, "mix");
            controller.abort();
          },
        },
        usb,
        engine,
        controller.signal,
      ),
      /aborted/,
    );
    assert.ok(wav.downloaded < wav.bytes);
  } finally {
    if (previous)
      Object.defineProperty(globalThis, "OfflineAudioContext", previous);
    else Reflect.deleteProperty(globalThis, "OfflineAudioContext");
    engine.dispose();
    mock.restoreAll();
  }
});

test("native transport routes WAV stems, changes the mix live, seeks and drops old voices", async () => {
  const { platform } = await import("../src/platform");
  const original = platform.audio;
  const log: Extract<AudioCommand, { action: "stream" }>[] = [];
  let state = 1;
  const bridge = {
    postMessage: async (message: AudioCommand) => {
      if (message.action !== "stream") throw Error("unexpected command");
      log.push(message);
      if (message.op === 0) return [8000, 4, 7];
      if (message.op === 6) return [800, 0, state, 0.5, 0.2, 0.4];
      return [];
    },
  };
  Object.assign(platform, { audio: bridge });
  const wav = virtualWav(100);
  const context = new FakeContext();
  context.destination.maxChannelCount = 2;
  const engine = new RehearsalEngine(context as unknown as AudioContext);
  mock.method(globalThis, "fetch", wav.fetcher);
  try {
    await engine.load(
      resources.map((r) => ({ ...r, mime: "audio/wav", bytes: wav.bytes })),
      new AbortController().signal,
      () => {},
    );
    assert.equal(engine.outputChannels, 4);
    engine.setPreferredRoute("0", { kind: "mono", channel: 3 });
    await engine.play();
    assert.equal(context.sources.length, 0);
    assert.equal(engine.playing, true);
    const first = log.find((e) => e.op === 1)!;
    assert.deepEqual(first.args, [2]);
    assert.ok(log.some((e) => e.op === 2 && e.pcm));
    engine.setMaster(0.7);
    engine.setTrack("1", 0.4, false);
    engine.setSoloTracks(["1"]);
    engine.setPreferredRoute("1", { kind: "stereo", firstChannel: 2 });
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(
      log.filter((e) => e.op === 3).at(-1)?.args,
      [0.7, 1, 0, 3, 1, 0.4, 1, 2, 2],
    );
    assert.equal(engine.meterPeak("0"), 0.2);
    assert.equal(engine.meterPeak(), 0.5);
    assert.equal(engine.position, 0.1);
    const superseded = engine.seek(8);
    const seeking = engine.seek(10);
    assert.equal(engine.transportPlaying, true);
    assert.equal(engine.transportBuffering, false);
    await Promise.all([superseded, seeking]);
    assert.equal(engine.playing, true);
    assert.ok(log.some((e) => e.voice === first.voice && e.op === 7));
    assert.equal(log.filter((e) => e.op === 1).length, 2);
    assert.equal(engine.position, 10);
    engine.fadeForCue(3);
    assert.deepEqual(log.find((e) => e.op === 5)?.args, [3, 1, 0]);
    engine.pause();
    assert.equal(engine.playing, false);
    await engine.play();
    const interrupted = engine.seek(4);
    engine.pause();
    await interrupted;
    assert.equal(engine.transportPlaying, false);
    state = 3;
    await engine.play();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(engine.playing, false);
    assert.ok(engine.runtimeError);
    engine.stop();
    assert.equal(engine.position, 0);
  } finally {
    engine.dispose();
    Object.assign(platform, { audio: original });
    mock.restoreAll();
  }
});

test("native MP3 and M4A playback uses cached ranges, bounded startup, seeks and releases decoder sessions", async () => {
  const { platform } = await import("../src/platform");
  const original = platform.audio;
  const ranges: number[] = [];
  const read: number[] = [];
  const open = new Set<string>();
  const kinds: string[] = [];
  Object.assign(platform, {
    audio: {
      postMessage: async (cmd: AudioCommand) => {
        if (cmd.action === "stream")
          return cmd.op === 0
            ? [8000, 2, 0]
            : cmd.op === 6
              ? [0, 14400, 1, 0, 0, 0]
              : [];
        if (cmd.action !== "decode") throw Error("Unexpected bridge command");
        switch (cmd.operation) {
          case "supported":
            return true;
          case "open":
            open.add(cmd.session);
            kinds.push(cmd.kind);
            return {
              start: cmd.kind === "mp3" ? 0 : cmd.bytes - 65536,
              size: 65536,
            };
          case "data":
            assert.equal(atob(cmd.data).length, 65536);
            return { channels: 1, sampleRate: 8000, frames: 800000 };
          case "read":
            assert.ok(open.has(cmd.session));
            read.push(cmd.first);
            return btoa("\x00\x40".repeat(cmd.count));
          case "close":
            open.delete(cmd.session);
            return true;
        }
      },
    },
  });
  const context = new FakeContext();
  mock.method(context, "decodeAudioData", () => assert.fail("Full decode"));
  mock.method(
    audioCache,
    "range",
    async (
      _r: Resource,
      a: number,
      b: number,
      _s: AbortSignal,
      _p: unknown,
      cacheOnly: boolean,
    ) => {
      assert.equal(cacheOnly, true);
      assert.equal(b - a + 1, 65536);
      ranges.push(a);
      return new ArrayBuffer(65536);
    },
  );
  const engine = new RehearsalEngine(context as unknown as AudioContext);
  try {
    const bytes = 160 * 1024 * 1024;
    await engine.load(
      resources.map((r, i) => ({
        ...r,
        bytes,
        name: i ? "test.mp3" : "test.m4a",
        mime: i ? "audio/mpeg" : "audio/mp4",
      })),
      new AbortController().signal,
      () => {},
      { cacheOnly: true },
    );
    assert.equal(engine.streaming, true);
    assert.deepEqual(kinds.sort(), ["m4a", "mp3"]);
    assert.deepEqual(
      ranges.sort((a, b) => a - b),
      [0, bytes - 65536],
    );
    assert.deepEqual(read, [0, 0, 16002, 16002]);
    await engine.play();
    assert.ok(engine.playing);
    await engine.seek(44);
    assert.ok(read.includes(44 * 8000));
  } finally {
    engine.dispose();
    Object.assign(platform, { audio: original });
    mock.restoreAll();
  }
  assert.equal(open.size, 0);
});
