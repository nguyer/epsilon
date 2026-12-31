import { test } from "node:test";
import assert from "node:assert/strict";
import { localSlides, type Signal } from "../src/slides/local-link";
import { DeviceTrust } from "../src/slides/local-trust";
import type { State } from "../src/slides/LocalControl";
import { readTrackTime } from "../src/slides/track-time";
import { setTimeout as sleep } from "node:timers/promises";

const track = {
  serviceId: "service",
  itemId: "item",
  trackId: "multitrack:D",
  musicalKey: "D",
  title: "Test",
  arrangementId: "arrangement",
  status: "playing",
  at: Date.now(),
  position: 1570,
  duration: 91000,
};
test("timing reports reject malformed transport and out-of-range timestamps", () => {
  assert.ok(readTrackTime(track));
  for (const patch of [
    { position: Infinity },
    { duration: 0 },
    { position: 999999 },
    { status: "next" },
    { itemId: "" },
    { command: "blank" },
  ])
    assert.equal(readTrackTime({ ...track, ...patch }), undefined);
});

test("a paired Charts device publishes time but never obtains slide control or a resource channel", async (t) => {
  const peers: Peer[] = [];
  class Channel extends EventTarget {
    readyState = "open";
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    constructor(
      readonly index: number,
      readonly id: number,
    ) {
      super();
    }
    send(data: string) {
      assert.equal(this.id, 0);
      queueMicrotask(() =>
        peers[1 - this.index]?.channels[0].onmessage?.({ data }),
      );
    }
    close() {}
  }
  class Peer extends EventTarget {
    channels: Channel[] = [];
    index = peers.push(this) - 1;
    iceGatheringState = "complete";
    localDescription?: RTCSessionDescriptionInit;
    remoteDescription?: RTCSessionDescriptionInit;
    createDataChannel(_: string, { id }: { id: number }) {
      return (this.channels[id] = new Channel(this.index, id));
    }
    createOffer() {
      return this.description("offer");
    }
    createAnswer() {
      return this.description("answer");
    }
    description(type: string) {
      return {
        type,
        sdp:
          "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1\r\na=fingerprint:sha-256 " +
          Array(32)
            .fill(type === "offer" ? "AB" : "CD")
            .join(":") +
          "\r\n",
      };
    }
    setLocalDescription(d: RTCSessionDescriptionInit) {
      this.localDescription = d;
    }
    setRemoteDescription(d: RTCSessionDescriptionInit) {
      this.remoteDescription = d;
      if (d.type === "answer") for (const p of peers) p.channels[0].onopen?.();
    }
    close() {}
  }
  Object.assign(globalThis, {
    RTCPeerConnection: Peer,
    window: new EventTarget(),
    document: new EventTarget(),
  });
  t.after(() => {
    for (const key of ["window", "document", "RTCPeerConnection"])
      Reflect.deleteProperty(globalThis, key);
  });
  const signals: ((event: Signal) => void)[] = [];
  const states: State[] = [];
  const commands: unknown[] = [];
  const bridges = [0, 1].map((index) =>
    localSlides({
      subscribe(cb) {
        signals[index] = cb;
        return () => {};
      },
      async send(message) {
        if (message.action === "signal") signals[1 - index](message);
        if (message.action === "join")
          for (const emit of signals)
            emit({ action: "connected", peer: "peer" });
      },
    }),
  );
  const off = bridges.map((bridge, i) =>
    bridge.subscribe(
      (event) => {
        if ("mode" in event) states[i] = event;
        else commands.push(event);
      },
      new DeviceTrust(
        { getItem: () => null, setItem: () => {} },
        "user",
        i ? "Charts" : "Slides",
      ),
      i ? "music" : undefined,
    ),
  );
  t.after(() => off.forEach((fn) => fn()));
  async function until(check: () => boolean) {
    for (let n = 0; n < 100 && !check(); n++) await sleep(10);
    assert.ok(check(), states.map((s) => s.mode).join(","));
  }
  await bridges[0].send({ action: "host" });
  signals[0]({ action: "hosting", value: "host" });
  await bridges[1].send({ action: "search" });
  signals[1]({ action: "hosts", value: ["host"] });
  await bridges[1].send({ action: "join", value: "host" });
  await until(() => !!states[0].musicRequest && states[1].mode === "waiting");
  assert.equal(states[0].code, states[1].code);
  peers[1].channels[0].send(JSON.stringify({ trackTime: track }));
  await sleep(1);
  assert.equal(states[0].musician, undefined);
  await bridges[0].send({ action: "approve", value: "peer" });
  await until(() => states[1].mode === "remote" && !!states[0].musician);
  peers[1].channels[0].send('"next"');
  await bridges[1].send({ action: "trackTime", value: track });
  await until(() => states[0].musician?.time?.position === 1570);
  assert.equal(states[0].controllers?.length, 0);
  assert.equal(states[1].share, undefined);
  assert.deepEqual(commands, []);
  await bridges[0].send({ action: "reject", value: "peer" });
  await until(() => !states[0].musician && states[1].mode === "idle");
});
