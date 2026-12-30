import { test } from "node:test";
import assert from "node:assert/strict";
import { discovery } from "../src/slides/discovery";
import type { Signal, Link } from "../src/slides/local-link";

function setup(supportsLan: boolean) {
  const events: Signal[] = [],
    server: Signal[] = [],
    native: Signal[] = [];
  let discovered!: (message: Signal) => void;
  const link: Link = {
    async send(message) {
      native.push(message);
    },
    subscribe(fn) {
      discovered = fn;
      return () => {};
    },
  };
  const socket = {
    readyState: 1,
    send(text: string) {
      server.push(JSON.parse(text));
    },
    close() {},
  } as unknown as WebSocket;
  const client = discovery(
    supportsLan ? link : undefined,
    () => socket,
    () => "signed-in",
  );
  client.subscribe((event) => events.push(event));
  return {
    events,
    server,
    native,
    client,
    open: () => socket.onopen!(new Event("open")),
    lan: (ids: string[], details?: Signal["details"]) =>
      discovered({ action: "hosts", value: ids, details }),
    message: (signal: Signal) =>
      socket.onmessage!(
        new MessageEvent("message", { data: JSON.stringify(signal) }),
      ),
    close: () => socket.onclose!({ code: 1006 } as CloseEvent),
  };
}
test("browser discovery authenticates, routes offers and releases only signaling on server outage", async () => {
  const s = setup(false);
  await s.client.send({ action: "host", value: "host" });
  s.open();
  assert.deepEqual(s.server, [
    {
      type: "subscribe",
      role: "discovery",
      token: "signed-in",
      serviceId: null,
    },
    { action: "host", value: "host" },
  ]);
  s.message({ action: "hosting", value: "host" });
  const iceServers = [
    {
      urls: ["turn:relay.example.org"],
      username: "test",
      credential: "temporary",
    },
  ];
  s.message({ action: "connected", peer: "abc", iceServers });
  assert.deepEqual(s.events.at(-1)?.iceServers, iceServers);
  const peer = s.events.at(-1)?.peer;
  assert.equal(peer, "server:abc");
  await s.client.send({ action: "signal", peer, value: "offer" });
  assert.deepEqual(s.server.at(-1), {
    action: "signal",
    peer: "abc",
    value: "offer",
  });
  s.close();
  assert.deepEqual(s.events.at(-1), { action: "lost", peer });
  await s.client.send({ action: "stop" });
});
test("native discovery deduplicates the combined listing and prefers a direct LAN introduction", async () => {
  const s = setup(true);
  await s.client.send({ action: "search" });
  s.open();
  s.message({ action: "hosts", value: ["same"] });
  s.lan(["same", "nearby"]);
  assert.deepEqual(s.events.at(-1), {
    action: "hosts",
    value: ["same", "nearby"],
  });
  await s.client.send({ action: "join", value: "same" });
  assert.deepEqual(s.native.at(-1), { action: "join", value: "same" });
  assert.ok(!s.server.some((e) => e.action === "join"));
  await s.client.send({ action: "stop" });
});
test("browser joins through server signaling", async () => {
  const s = setup(false);
  await s.client.send({ action: "search" });
  s.open();
  s.message({ action: "hosts", value: ["browser"] });
  await s.client.send({ action: "join", value: "browser" });
  assert.deepEqual(s.server.at(-1), { action: "join", value: "browser" });
  await s.client.send({ action: "stop" });
});

test("one entry per host, with authenticated names preferred and LAN names available offline", async () => {
  const s = setup(true);
  await s.client.send({ action: "search" });
  s.open();
  const online = { device: "Front desk", username: "sam" };
  const local = { device: "Booth", username: "alex" };
  s.message({ action: "hosts", value: ["one"], details: { one: online } });
  s.lan(["one", "two"], { one: local, two: local });
  assert.deepEqual(s.events.at(-1), {
    action: "hosts",
    value: ["one", "two"],
    details: { one: online, two: local },
  });
  s.close();
  assert.deepEqual(s.events.at(-1)?.details, { one: local, two: local });
  await s.client.send({ action: "stop" });
});
