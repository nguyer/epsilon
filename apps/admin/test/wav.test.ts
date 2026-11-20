import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { pcmSample, openWav, audioRange } from "../src/audio/wav";
import type { Resource } from "@church/music-model";
test("streaming decodes PCM signedness, 24-bit sign extension and float samples", () => {
  const view = new DataView(new ArrayBuffer(8));
  view.setUint8(0, 0);
  assert.equal(pcmSample(view, 0, 1, 8), -1);
  view.setInt16(0, -16384, true);
  assert.equal(pcmSample(view, 0, 1, 16), -0.5);
  view.setUint8(0, 0);
  view.setUint8(1, 0);
  view.setUint8(2, 128);
  assert.equal(pcmSample(view, 0, 1, 24), -1);
  view.setInt32(0, 1073741824, true);
  assert.equal(pcmSample(view, 0, 1, 32), 0.5);
  view.setFloat32(0, 0.25, true);
  assert.equal(pcmSample(view, 0, 3, 32), 0.25);
  view.setFloat64(0, -0.125, true);
  assert.equal(pcmSample(view, 0, 3, 64), -0.125);
  view.setFloat32(0, NaN, true);
  assert.equal(pcmSample(view, 0, 3, 32), 0);
});
test("streaming refuses full-file or incomplete responses rather than allocating a whole large WAV", async () => {
  const resource = {
    id: "a",
    name: "Large.wav",
    bytes: 1200000000,
  } as Resource;
  try {
    mock.method(
      globalThis,
      "fetch",
      async () => new Response(new Uint8Array(12), { status: 200 }),
    );
    await assert.rejects(
      audioRange(resource, 0, 11, new AbortController().signal),
      /requested audio range/,
    );
    mock.restoreAll();
    mock.method(
      globalThis,
      "fetch",
      async () =>
        new Response(new Uint8Array(4), {
          status: 206,
          headers: { "Content-Range": "bytes 0-65535/1200000000" },
        }),
    );
    await assert.rejects(
      audioRange(resource, 0, 11, new AbortController().signal),
      /Incomplete audio range/,
    );
  } finally {
    mock.restoreAll();
  }
});
