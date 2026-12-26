import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeStem } from "../src/audio/usb-preview";

test("USB previews interleave channels as signed PCM16LE and saturate at each limit", () => {
  const channels = [
    new Float32Array([0.5, -1, 1.2]),
    new Float32Array([-0.5, 1, -1.2]),
  ];
  const pcm = encodeStem({
    length: 3,
    numberOfChannels: 2,
    getChannelData: (i) => channels[i],
  });
  assert.deepEqual(
    [...Buffer.from(pcm, "base64")],
    [0, 64, 0, 192, 0, 128, 255, 127, 255, 127, 0, 128],
  );
});
