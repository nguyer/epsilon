import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { slidesIce } from "../src/modules/slides-ice.js";
import { SlidesDiscovery } from "../src/modules/slides-discovery.js";

test("STUN defaults, LAN-only discovery and config validation", () => {
  assert.deepEqual(slidesIce({})(), [
    { urls: ["stun:stun.cloudflare.com:3478"] },
  ]);
  assert.deepEqual(slidesIce({ SLIDES_STUN_URLS: "" })(), []);
  assert.throws(
    () => slidesIce({ SLIDES_TURN_URLS: "turn:example.org" }),
    /SECRET/,
  );
  for (const url of [
    "turn:x:99999",
    "stun:x",
    "turn:alice:secret@x",
    "turns:x?transport=udp",
    "https://example.org",
  ])
    assert.throws(
      () => slidesIce({ SLIDES_TURN_URLS: url, SLIDES_TURN_SECRET: "secret" }),
      /Invalid/,
    );
});
test("only pairing participants receive independent expiring relay credentials", () => {
  const secret = randomUUID();
  const urls = [
    "turn:relay.example.org:3478?transport=udp",
    "turns:relay.example.org:5349?transport=tcp",
  ];
  const ice = slidesIce({
    SLIDES_STUN_URLS: "",
    SLIDES_TURN_URLS: urls.join(", "),
    SLIDES_TURN_SECRET: secret,
  });
  type Client = {
    messages: { action: string; iceServers?: ReturnType<typeof ice> }[];
  };
  const directory = new SlidesDiscovery<Client>(
    (client, event) =>
      client.messages.push(event as Client["messages"][number]),
    ice,
  );
  const host: Client = { messages: [] },
    guest: Client = { messages: [] },
    other: Client = { messages: [] };
  const value = randomUUID();
  directory.handle(host, { action: "host", value });
  directory.handle(guest, { action: "search" });
  directory.handle(other, { action: "search" });
  assert.ok(
    [host, guest, other].every((c) => c.messages.every((m) => !m.iceServers)),
  );
  directory.handle(guest, { action: "join", value });
  assert.ok(other.messages.every((m) => !m.iceServers));
  const users = new Set<string>();
  for (const client of [host, guest]) {
    const server = client.messages.at(-1)!.iceServers![0];
    assert.deepEqual(server.urls, urls);
    const username = server.username!;
    users.add(username);
    assert.ok(
      Math.abs(Number(username.split(":")[0]) - Date.now() / 1000 - 43200) < 3,
    );
    assert.equal(
      server.credential,
      createHmac("sha1", secret).update(username).digest("base64"),
    );
    assert.ok(!JSON.stringify(client.messages).includes(secret));
  }
  assert.equal(users.size, 2);
  directory.close(host);
});
