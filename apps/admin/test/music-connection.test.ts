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

test("Charts peers remember pairing, follow one eligible Music device and accept reassignment from Slides", async (t) => {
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
      if (this.index < 6) assert.equal(this.id, 0);
      queueMicrotask(() =>
        peers[this.index ^ 1]?.channels[0].onmessage?.({ data }),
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
      if (d.type === "answer")
        for (const p of peers.slice(-2)) p.channels[0].onopen?.();
    }
    close() {}
  }
  Object.assign(globalThis, {
    RTCPeerConnection: Peer,
    window: new EventTarget(),
    document: new EventTarget(),
  });
  const signals: ((event: Signal) => void)[] = [];
  const states: State[] = [];
  const commands: unknown[] = [];
  class TestTrust extends DeviceTrust {
    override async permissions(
      proof: Parameters<DeviceTrust["permissions"]>[0],
    ) {
      return {
        slides: proof.name !== "Reader",
        songs: false,
        plans: false,
        expires: Date.now() + 60000,
      };
    }
  }
  const identities = ["Slides", "Charts", "Reader", "Second", "Controller"].map(
    (name) => {
      const values = new Map<string, string>();
      return new TestTrust(
        {
          getItem: (key) => values.get(key) ?? null,
          setItem: (key, value) => {
            values.set(key, value);
          },
        },
        "user",
        name,
      );
    },
  );
  const bridges = [0, 1, 2, 3, 4].map((index) =>
    localSlides({
      subscribe(cb) {
        signals[index] = cb;
        return () => {};
      },
      async send(message) {
        if (message.action === "signal")
          signals[index === 0 ? Number(message.peer) : 0](message);
        if (message.action === "join")
          for (const emit of [signals[0], signals[index]])
            emit({ action: "connected", peer: String(index) });
      },
    }),
  );
  const off = bridges.map((bridge, i) =>
    bridge.subscribe(
      (event) => {
        if ("mode" in event) states[i] = event;
        else commands.push(event);
      },
      identities[i],
      i && i !== 4 ? "music" : undefined,
    ),
  );
  t.after(() => off.forEach((fn) => fn()));
  t.after(() => {
    for (const key of ["window", "document", "RTCPeerConnection"])
      Reflect.deleteProperty(globalThis, key);
  });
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
  assert.equal(!!states[0].musician, false);
  await bridges[0].send({ action: "approve", value: "1", remember: true });
  await until(() => states[1].mode === "remote" && !!states[0].musician);
  peers[1].channels[0].send('"next"');
  await bridges[1].send({ action: "trackTime", value: track });
  await until(() => states[0].musician?.time?.position === 1570);
  assert.equal(states[0].controllers?.length, 0);
  assert.equal(states[1].share, undefined);
  assert.deepEqual(commands, []);
  assert.equal(states[1].musicRole, true);
  assert.equal(identities[0].devices[0].charts, true);
  assert.equal(identities[1].devices[0].host, "host");
  async function join(i: number, remembered = false) {
    await bridges[i].send({ action: remembered ? "auto" : "search" });
    signals[i]({ action: "hosts", value: ["host"] });
    if (!remembered) await bridges[i].send({ action: "join", value: "host" });
    if (!remembered) {
      await until(() => states[0].request === String(i));
      await bridges[0].send({ action: "approve", value: String(i) });
    }
    await until(
      () =>
        states[i].mode === "remote" &&
        !!states[0].charts?.some((c) => c.id === String(i)),
    );
  }
  await join(2);
  await join(3);
  assert.equal(states[2].trackTime?.position, 1570);
  assert.equal(states[3].musicRole, false);
  const assign = (i: number) =>
    bridges[0].send({
      action: "assignMusic",
      value: states[0].charts?.find((d) => d.id === String(i))?.slot,
    });
  await assign(2);
  assert.equal(states[0].musician?.id, "1");
  await bridges[4].send({ action: "search" });
  signals[4]({ action: "hosts", value: ["host"] });
  await bridges[4].send({ action: "join", value: "host" });
  await until(() => states[0].request === "4");
  await bridges[0].send({ action: "approve", value: "4" });
  await until(() => states[4].roster?.charts?.length === 3);
  const roster = states[4].roster!.charts!;
  assert.equal(roster[1].eligible, false);
  assert.equal(roster[0].assigned, true);
  await bridges[4].send({ action: "assignMusic", value: roster[1].slot });
  await sleep(1);
  assert.equal(states[1].musicRole, true);
  await bridges[4].send({ action: "assignMusic", value: roster[2].slot });
  await until(() => !!states[3].musicRole && !states[1].musicRole);
  peers[1].channels[0].send(JSON.stringify({ trackTime: track }));
  await sleep(1);
  assert.equal(states[0].musician?.time, undefined);
  await bridges[3].send({
    action: "trackTime",
    value: { ...track, position: 5000 },
  });
  await until(
    () =>
      states[2].trackTime?.position === 5000 &&
      states[1].trackTime?.position === 5000,
  );
  await bridges[0].send({ action: "reject", value: "3" });
  await until(() => !!states[1].musicRole);
  await bridges[0].send({ action: "reject", value: "1" });
  await until(() => !states[0].musician && states[1].mode === "idle");
  assert.equal(states[2].musicRole, false);
  await join(1, true);
  await until(() => !!states[1].musicRole);
  await bridges[1].send({ action: "forget" });
  await until(
    () => !identities[0].devices.length && !identities[1].devices.length,
  );
  await bridges[1].send({ action: "remember" });
  await until(() => states[0].rememberRequest === "1");
  await bridges[0].send({ action: "remember", value: "1" });
  await until(
    () => !!identities[0].devices.length && !!identities[1].devices.length,
  );
});
