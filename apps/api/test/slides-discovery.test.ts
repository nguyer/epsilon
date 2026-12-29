import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { SlidesDiscovery } from "../src/modules/slides-discovery.js";

test("signaling is restricted to the specific pair and cannot forward commands or files", () => {
  type Peer = { events: { action: string; value?: unknown; peer?: string }[] };
  const server = new SlidesDiscovery<Peer>((client, msg) =>
    client.events.push(msg as Peer["events"][number]),
  );
  const host: Peer = { events: [] },
    one: Peer = { events: [] },
    two: Peer = { events: [] },
    other: Peer = { events: [] };
  const id = randomUUID();
  server.handle(host, { action: "host", value: id });
  for (const client of [one, two, other])
    server.handle(client, { action: "search" });
  assert.deepEqual(one.events[0], { action: "hosts", value: [id] });
  for (const client of [one, two])
    server.handle(client, { action: "join", value: id });
  const peer = one.events.at(-1)!.peer;
  assert.notEqual(peer, two.events.at(-1)!.peer);
  const offer = {
    action: "signal",
    peer,
    value: "v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n",
  };
  server.handle(two, offer);
  assert.equal(one.events.length, 2);
  server.handle(host, offer);
  assert.deepEqual(one.events.at(-1), offer);
  assert.equal(two.events.length, 2);
  server.handle(one, offer);
  assert.deepEqual(host.events.at(-1), offer);
  assert.throws(() => server.handle(one, { action: "next", peer }));
  assert.throws(() =>
    server.handle(one, { action: "signal", peer, value: "media" }),
  );
  server.close(one);
  assert.equal(host.events.at(-1)?.action, "lost");
  assert.equal(two.events.length, 2);
  server.close(host);
  assert.equal(two.events.at(-1)?.action, "lost");
  assert.deepEqual(other.events.at(-1), { action: "hosts", value: [] });
});

test("host listings use the signed-in username and discard labels on disconnect", () => {
  const messages: unknown[] = [];
  const server = new SlidesDiscovery<object>((_, msg) => messages.push(msg));
  const id = randomUUID(),
    host = {},
    guest = {};
  server.handle(guest, { action: "search" });
  const offer = {
    action: "host",
    value: id,
    device: "Front desk",
    kind: "tablet",
    title: "Sunday worship",
  };
  assert.throws(() =>
    server.handle(host, { ...offer, username: "different" }, "sam"),
  );
  server.handle(host, offer, "sam");
  assert.deepEqual(messages.at(-1), {
    action: "hosts",
    value: [id],
    details: {
      [id]: {
        device: "Front desk",
        kind: "tablet",
        title: "Sunday worship",
        username: "sam",
      },
    },
  });
  server.close(host);
  assert.deepEqual(messages.at(-1), { action: "hosts", value: [] });
});
