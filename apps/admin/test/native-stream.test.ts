import { test } from "node:test";
import assert from "node:assert/strict";
import {
  encodeBlock,
  nativeDevice,
  NativeVoice,
} from "../src/audio/native-stream";
import { padCrossfadeIn } from "../src/audio/pad-envelope";

test("native packets maintain sample phase across buffer joins, duplicate mono and pad absent stems with silence", () => {
  const left = Float32Array.of(0, 0.5, 0, -0.5, 0);
  const buffer = {
    sampleRate: 8000,
    numberOfChannels: 1,
    getChannelData: () => left,
  } as unknown as AudioBuffer;
  const block = {
    start: 0,
    end: 5 / 8000,
    inputs: [{ buffer, offset: 0 }, undefined],
  };
  const packet = (frame: number, n: number) =>
    Buffer.from(encodeBlock(block, frame / 16000, 16000, n), "base64");
  const combined = packet(0, 8);
  assert.deepEqual(Buffer.concat([packet(0, 3), packet(3, 5)]), combined);
  assert.equal(combined.readInt16LE(8), 8192);
  assert.equal(combined.readInt16LE(10), 8192);
  assert.equal(combined.readInt32LE(12), 0);
});
test("native polling requires explicit host support", async () => {
  for (const supported of [false, true]) {
    const device = await nativeDevice({
      postMessage: async (request) => {
        assert.deepEqual(request, {
          action: "stream",
          op: 0,
          voice: 0,
          args: [1],
        });
        return supported ? [48000, 4, 1, 1] : [48000, 4, 1];
      },
    });
    assert.equal(!!device?.nativePolling, supported);
  }
});
test("old native clients leave playback with the web engine", async () => {
  assert.equal(
    await nativeDevice({
      postMessage: async () => {
        throw Error("unknown");
      },
    }),
    undefined,
  );
  assert.equal(
    await nativeDevice({ postMessage: async () => [48000, 33, 1] }),
    undefined,
  );
});
test("cancellation while reading a pad never starts audio", async () => {
  const ops: number[] = [];
  const voice = new NativeVoice(
    {
      device: { rate: 48000, outputs: 4, device: 1 },
      offset: 0,
      count: 1,
      duration: 1,
      loop: true,
      mix: () => [1, 1, 1, 0, 2],
      read: async () => {
        voice.stop();
        return { start: 0, end: 1, inputs: [undefined] };
      },
      ended: () => assert.fail(),
    },
    {
      postMessage: async (command) => {
        if (command.action === "stream") ops.push(command.op);
      },
    },
  );
  await assert.rejects(voice.start(padCrossfadeIn(0, 8, true)), /aborted/);
  assert.deepEqual(ops, [1, 7]);
});

test("a failed native start identifies the rejected command and output format", async () => {
  const voice = new NativeVoice(
    {
      device: { rate: 48000, outputs: 4, device: 1 },
      offset: 0,
      count: 1,
      duration: 1,
      loop: false,
      mix: () => [1, 1, 1, 0, 2],
      read: async () => ({ start: 0, end: 1, inputs: [undefined] }),
      ended: () => assert.fail(),
    },
    {
      postMessage: async (command) => {
        if (command.action === "stream" && command.op === 4)
          throw new Error("Audio unavailable");
        return [];
      },
    },
  );
  try {
    await assert.rejects(
      voice.start(),
      /Start, 4 outputs, 48000 Hz.*Audio unavailable/,
    );
  } finally {
    voice.stop();
  }
});

test("iOS status replies drive the next poll until the voice stops", async () => {
  const pending: ((status: number[]) => void)[] = [];
  const voice = new NativeVoice(
    {
      device: { rate: 48000, outputs: 4, device: 1, nativePolling: true },
      offset: 0,
      count: 1,
      duration: 1,
      loop: false,
      mix: () => [1, 1, 1, 0, 2],
      read: async () => ({ start: 0, end: 1, inputs: [undefined] }),
      ended: () => assert.fail(),
    },
    {
      postMessage: async (command) => {
        if (command.action === "stream" && command.op === 6) {
          assert.ok("nativePolling" in command && command.nativePolling);
          return new Promise<number[]>((resolve) => pending.push(resolve));
        }
        return [];
      },
    },
  );
  try {
    await voice.start();
    assert.equal(pending.length, 1);
    pending[0]([2400, 45600, 1, 0, 0]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pending.length, 2);
    voice.stop();
    pending[1]([4800, 43200, 1, 0, 0]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(pending.length, 2);
  } finally {
    voice.stop();
  }
});

test("native resampling carries adjacent samples across a fractional window boundary", async () => {
  const { NativeDecoder } = await import("../src/audio/native-decoder");
  const { setAudioCacheUser } = await import("../src/audio/range-cache");
  setAudioCacheUser("decoder-overlap");
  const reads: number[] = [];
  const decoder = new NativeDecoder(
    {
      id: "test",
      name: "song.mp3",
      mime: "audio/mpeg",
      kind: "practice",
      bytes: 1000000,
    },
    false,
    {
      async postMessage(command) {
        if (command.action !== "decode") throw Error();
        if (command.operation === "open")
          return { channels: 1, sampleRate: 44100, frames: 441000 };
        if (command.operation === "read") {
          reads.push(command.first);
          return btoa("\x00\x40".repeat(command.count));
        }
      },
    },
  );
  const ctx = {
    createBuffer(channels: number, n: number, sampleRate: number) {
      const data = new Float32Array(n);
      return {
        sampleRate,
        numberOfChannels: channels,
        length: n,
        getChannelData: () => data,
      } as unknown as AudioBuffer;
    },
  };
  const signal = new AbortController().signal;
  await decoder.open(signal, "playback");
  const end = 1.00001;
  const a = await decoder.read(ctx, 0, end, signal, "playback");
  const b = await decoder.read(ctx, end, 2, signal, "playback");
  assert.deepEqual(reads, [0, 44102]);
  assert.equal(a!.buffer.getChannelData(0)[44100], 0.5);
  assert.equal(b!.buffer.getChannelData(0)[0], 0.5);
  assert.ok(Math.abs(b!.offset - 0.00001) < 1e-10);
  decoder.close();
});
