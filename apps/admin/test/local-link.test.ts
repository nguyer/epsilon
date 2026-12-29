import { test } from "node:test";
import assert from "node:assert/strict";
import {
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
