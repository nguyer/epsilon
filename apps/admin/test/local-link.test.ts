import { test } from "node:test";
import assert from "node:assert/strict";
import {
  deferredOffer,
  joinDiagnostics,
  localSlides,
  pairingCode,
  type Signal,
} from "../src/slides/local-link";

test("pairing binds the offer and answer and rejects missing fingerprints", async () => {
  const sdp = (byte: string) =>
    "v=0\r\na=fingerprint:sha-256 " + Array(32).fill(byte).join(":") + "\r\n";
  const code = await pairingCode(sdp("AB"), sdp("34"));
  assert.match(code, /^\d{6}$/);
  assert.equal(code, await pairingCode(sdp("ab"), sdp("34")));
  await assert.rejects(pairingCode("", sdp("34")));
});
test("local control only joins discovered sessions and never forwards unpaired commands", async () => {
  let emit!: (event: Signal) => void;
  const sent: Signal[] = [];
  const client = localSlides({
    async send(command) {
      sent.push(command);
    },
    subscribe(callback) {
      emit = callback;
      return () => {};
    },
  });
  const events: unknown[] = [];
  const off = client.subscribe((e) => events.push(e));
  await client.send({ action: "search" });
  emit({ action: "hosts", value: ["demo"] });
  await client.send({ action: "join", value: "unknown" });
  await client.send({ action: "command", value: "next" });
  assert.deepEqual(sent, [{ action: "search" }]);
  await client.send({ action: "join", value: "demo" });
  assert.equal(sent.at(-1)?.value, "demo");
  await client.send({ action: "stop" });
  emit({ action: "connected" });
  assert.deepEqual(events.at(-1), { mode: "idle", hosts: [], peer: undefined });
  off();
});

test("browsing releases discovery on dismiss, hosting requires an explicit request and survives dismiss", async () => {
  const sent: Signal[] = [];
  const client = localSlides({
    send: async (m) => {
      sent.push(m);
    },
    subscribe: () => () => {},
  });
  const events: unknown[] = [];
  client.subscribe((event) => events.push(event));
  await client.send({ action: "search" });
  await client.send({ action: "dismiss" });
  assert.deepEqual(
    sent.map((m) => m.action),
    ["search", "stop"],
  );
  await client.send({ action: "search" });
  await client.send({ action: "host", value: "Sunday worship" });
  await client.send({ action: "dismiss" });
  assert.deepEqual(
    sent.map((m) => m.action),
    ["search", "stop", "search", "stop", "host"],
  );
  assert.equal(sent.at(-1)?.title, "Sunday worship");
  await client.send({ action: "stop" });
});
test("selected service title stays visible during connection", async () => {
  let emit!: (message: Signal) => void;
  const client = localSlides({
    send: async () => {},
    subscribe: (f) => {
      emit = f;
      return () => {};
    },
  });
  const events: unknown[] = [];
  client.subscribe((event) => events.push(event));
  await client.send({ action: "search" });
  emit({
    action: "hosts",
    value: ["one"],
    details: { one: { title: "Sunday", device: "Booth", username: "Alex" } },
  });
  await client.send({ action: "join", value: "one" });
  await client.send({ action: "dismiss" });
  assert.deepEqual(events.at(-1), {
    mode: "connecting",
    peer: "one",
    hosts: [],
    title: "Sunday",
  });
  await client.send({ action: "stop" });
});

test("an advertised successor alone cannot displace a host, and a failed probe restores discovery", async () => {
  const sent: Signal[] = [];
  let emit!: (s: Signal) => void;
  const bridge = localSlides({
    send: async (s) => {
      sent.push(s);
    },
    subscribe: (fn) => {
      emit = fn;
      return () => {};
    },
  });
  const off = bridge.subscribe(() => {}, {
    device: "Booth",
    displayName: "Presenter",
    kind: "desktop",
  } as import("../src/slides/local-trust").DeviceTrust);
  const host = crypto.randomUUID(),
    successor = {
      host: crypto.randomUUID(),
      key: "backup",
      token: crypto.randomUUID(),
    };
  try {
    await bridge.restore!({
      user: "me",
      service: "s",
      title: "Service",
      saved: Date.now(),
      connection: {
        role: "host",
        promoted: false,
        host,
        grants: [],
        successor,
      },
    });
    await new Promise((r) => setImmediate(r));
    emit({ action: "hosts", value: [successor.host] });
    assert.equal(sent.at(-1)?.action, "join");
    emit({ action: "failed" });
    await new Promise((r) => setImmediate(r));
    assert.equal(sent.at(-1)?.action, "host");
    assert.equal(sent.at(-1)?.value, host);
    emit({ action: "hosting", value: host });
    assert.equal(bridge.snapshot!(Date.now())?.role, "host");
  } finally {
    off();
  }
});

test("a stalled introduction retries only the chosen host once, then explains the failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let emit!: (s: Signal) => void;
  const sent: Signal[] = [];
  const states: unknown[] = [];
  const client = localSlides({
    send: async (s) => {
      sent.push(s);
    },
    subscribe(listener) {
      emit = listener;
      return () => {};
    },
  });
  const off = client.subscribe((event) => states.push(event));
  try {
    await client.send({ action: "search" });
    emit({ action: "hosts", value: ["first", "second"] });
    await client.send({ action: "join", value: "second" });
    t.mock.timers.tick(10000);
    await Promise.resolve();
    assert.deepEqual(
      sent.slice(-2).map((s) => s.action),
      ["stop", "search"],
    );
    emit({ action: "hosts", value: ["first"] });
    assert.equal(sent.at(-1)?.action, "search");
    emit({ action: "hosts", value: ["first", "second"] });
    assert.deepEqual(sent.at(-1), { action: "join", value: "second" });
    t.mock.timers.tick(15000);
    assert.equal(sent.filter((s) => s.action === "join").length, 2);
    assert.deepEqual(states.at(-1), {
      mode: "failed",
      peer: undefined,
      hosts: [],
      joinFailure: "host",
    });
  } finally {
    off();
  }
});
test("cancel during a retry does not restart discovery", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let emit!: (s: Signal) => void;
  const sent: Signal[] = [];
  const client = localSlides({
    send: async (s) => {
      sent.push(s);
    },
    subscribe(listener) {
      emit = listener;
      return () => {};
    },
  });
  const off = client.subscribe(() => {});
  await client.send({ action: "search" });
  emit({ action: "hosts", value: ["demo"] });
  await client.send({ action: "join", value: "demo" });
  t.mock.timers.tick(10000);
  await client.send({ action: "stop" });
  t.mock.timers.tick(40000);
  assert.equal(sent.filter((s) => s.action === "search").length, 1);
  off();
});

test("connection diagnostics report UDP paths and checks without addresses or credentials", async () => {
  const pc = {
    iceConnectionState: "failed",
    localDescription: {
      sdp: "a=candidate:1 1 udp 1234 private.local 333 typ host\r\na=ice-pwd:secret",
    },
    remoteDescription: {
      sdp: "a=candidate:1 1 UDP 1234 10.0.0.1 333 typ host\r\na=candidate:2 1 tcp 1234 private.local 9 typ host",
    },
    getStats: async () =>
      new Map([
        [
          1,
          {
            type: "candidate-pair",
            state: "failed",
            requestsSent: 7,
            responsesReceived: 0,
          },
        ],
      ]),
  } as unknown as RTCPeerConnection;
  assert.equal(
    await joinDiagnostics(pc),
    "ICE failed · L 1u/1m · R 1u/0m · P 0/1 · TX 7 · RX 0",
  );
});

test("retry defers mDNS candidates only for a single application channel, preserving fingerprints", () => {
  const session =
    "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 AB:CD\r\n";
  const candidate = "candidate:1 1 udp 1234 host.local 333 typ host";
  const other = "candidate:2 1 udp 4567 10.0.0.1 334 typ host";
  const sdp =
    session +
    "a=" +
    candidate +
    "\r\na=" +
    other +
    "\r\na=end-of-candidates\r\n";
  assert.deepEqual(deferredOffer(sdp), {
    offer: session,
    candidates: [candidate, other].map((candidate) => ({
      candidate,
      sdpMLineIndex: 0,
    })),
  });
  assert.equal(deferredOffer(session + "a=" + other + "\r\n"), undefined);
  assert.equal(deferredOffer(sdp + session), undefined);
});
