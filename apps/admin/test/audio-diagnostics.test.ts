import { test } from "node:test";
import assert from "node:assert/strict";
import { detectPlatform } from "../src/platform";

test("audio diagnostics are separate from MIDI and return only matching replies", async () => {
  const devices = [{ id: "7", name: "USB", rate: 48000, channels: 4 }];
  const port = Object.assign(new EventTarget(), {
    postMessage(message: string) {
      const { id, action, device, channel } = JSON.parse(message);
      const send = (data: object) =>
        port.dispatchEvent(
          new MessageEvent("message", { data: JSON.stringify(data) }),
        );
      send({ reply: "other", error: "ignore" });
      if (action === "list") send({ reply: id, value: devices });
      else if (action === "test" && (device !== "7" || channel > 4))
        send({ reply: id, error: "Output unavailable" });
      else send({ reply: id });
    },
  });
  const host = Object.assign(new EventTarget(), {
    epsilonAudioV1: port,
    navigator: {},
  }) as unknown as Window;
  assert.equal(detectPlatform(host).audio, undefined);
  Object.assign(host, { top: host });
  const android = detectPlatform(host);
  assert.equal(android.capabilities.nativeMidi, false);
  assert.equal(android.capabilities.audioDiagnostics, true);
  assert.deepEqual(
    await android.audio!.postMessage({ action: "list" }),
    devices,
  );
  await android.audio!.postMessage({ action: "test", device: "7", channel: 4 });
  await assert.rejects(
    android.audio!.postMessage({ action: "test", device: "7", channel: 5 }),
    /Output unavailable/,
  );
  const ios = { postMessage: async () => devices };
  Object.assign(host, { webkit: { messageHandlers: { epsilonAudioV1: ios } } });
  assert.equal(detectPlatform(host).audio, ios);
});
