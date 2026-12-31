import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultStyle, type Room } from "@church/slides-model";
import {
  LocalShare,
  sharedDeck,
  isSelection,
  type Presentation,
} from "../src/slides/local-share";

function pair() {
  const sides = [
    new Map<number, RTCDataChannel>(),
    new Map<number, RTCDataChannel>(),
  ];
  const failed: number[] = [];
  function open(side: number) {
    const peer = {
      createDataChannel(_name: string, { id }: { id: number }) {
        const channel = {
          readyState: "open",
          bufferedAmount: 0,
          send(payload: string | Uint8Array) {
            const data =
              typeof payload === "string" ? payload : payload.slice().buffer;
            queueMicrotask(() =>
              sides[1 - side].get(id)!.onmessage!(
                new MessageEvent("message", { data }),
              ),
            );
          },
        } as unknown as RTCDataChannel;
        sides[side].set(id, channel);
        return channel;
      },
    } as unknown as RTCPeerConnection;
    return new LocalShare(peer, side === 0, () => {
      failed.push(side);
    });
  }
  return { host: open(0), guest: open(1), failed, sides };
}

const record = {
  key: "item",
  updatedBy: "editor",
  updatedAt: "",
  revision: 1,
  data: { private: "editor record" },
};
const room: Room = {
  service: { id: "demo", title: "Test", revision: 1, archivedAt: null },
  live: record,
  peers: [
    {
      clientId: "secret",
      name: "editor",
      target: "",
      draft: "private",
      seen: 1,
    },
  ],
  items: [
    {
      id: "one",
      title: "Announcements",
      kind: "other",
      style: defaultStyle,
      record,
      lines: [],
      sourceHash: "",
      warnings: [],
      arrangementId: null,
      slides: [{ id: "first", section: "", text: "á".repeat(25000) }],
    },
  ],
};
const frame = {
  live: {
    style: defaultStyle,
    itemId: "one",
    slideId: "first",
    blank: false,
    text: "hello",
  },
  itemId: "one",
  preview: 0,
  paused: false,
};

test(
  "approved remote receives multi-chunk slides, subsequent offline revisions and live cues while files are backpressured",
  { timeout: 3000 },
  async () => {
    const { host, guest, failed, sides } = pair();
    const deck = sharedDeck(room);
    assert.doesNotMatch(JSON.stringify(deck), /private|editor|secret/);
    const read = async () => new Blob(["sample"]);
    const next = () =>
      new Promise<Presentation>((resolve) => guest.subscribe(resolve));
    const initial = next();
    host.active = guest.active = true;
    host.publish(deck, frame, new Set(["file"]), read);
    assert.equal(
      (await initial).room.items[0].slides[0].text,
      room.items[0].slides[0].text,
    );
    const files = sides[0].get(2)!;
    Object.assign(files, { bufferedAmount: 500000 });
    const pending = guest.request("file");
    const revised = sharedDeck({
      ...room,
      service: { ...room.service, title: "Changed offline" },
    });
    const edit = new Promise<Presentation>((resolve) =>
      guest.subscribe((p) => {
        if (p.room.service.title === "Changed offline") resolve(p);
      }),
    );
    host.publish(revised, { ...frame, paused: true }, new Set(["file"]), read);
    assert.equal((await edit).frame.paused, true);
    const cue = new Promise<Presentation>((resolve) =>
      guest.subscribe((p) => {
        if (p.frame.live.blank) resolve(p);
      }),
    );
    host.publish(
      revised,
      { ...frame, live: { ...frame.live, blank: true } },
      new Set(["file"]),
      read,
    );
    assert.equal((await cue).room.service.title, "Changed offline");
    Object.assign(files, { bufferedAmount: 0 });
    assert.equal(await (await pending)?.text(), "sample");
    assert.deepEqual(failed, []);
  },
);

test(
  "resources require approval and membership, preserve binary contents and release pending requests on disconnect",
  { timeout: 3000 },
  async () => {
    const { host, guest, failed } = pair();
    const calls: string[] = [];
    const source = new Blob(
      [Uint8Array.from({ length: 1100000 }, (_, i) => i % 256)],
      { type: "video/mp4" },
    );
    const read = async (url: string) => {
      calls.push(url);
      return source;
    };
    assert.equal(await guest.request("image"), undefined);
    host.active = guest.active = true;
    host.publish(sharedDeck(room), frame, new Set(["image"]), read);
    const [denied, file] = await Promise.all([
      guest.request("/api/account"),
      guest.request("image"),
    ]);
    assert.equal(denied, undefined);
    assert.deepEqual(calls, ["image"]);
    assert.equal(file?.type, source.type);
    assert.deepEqual(await file?.arrayBuffer(), await source.arrayBuffer());
    host.publish(sharedDeck(room), frame, new Set(), read);
    assert.equal(await guest.request("image"), undefined);
    const pending = guest.request("image");
    guest.close();
    host.close();
    assert.equal(await pending, undefined);
    assert.deepEqual(calls, ["image"]);
    assert.deepEqual(failed, []);
  },
);
test("remote selections accept only typed item and slide identifiers", () => {
  assert.ok(isSelection({ itemId: "one", slideId: "first", take: true }));
  assert.ok(isSelection({ itemId: "one" }));
  assert.ok(isSelection({ itemId: "one", followTrack: true }));
  assert.ok(!isSelection({ itemId: "one", followTrack: "true" }));
  assert.ok(!isSelection({ itemId: "one", take: "false" }));
  assert.ok(!isSelection({ slideId: "first" }));
});

test("a remote screen receives configured audience and confidence outputs with the live cue", async () => {
  const { host, guest } = pair();
  const next = new Promise<Presentation>((resolve) => guest.subscribe(resolve));
  host.active = guest.active = true;
  const deck = sharedDeck({
    ...room,
    outputs: [
      {
        id: "stream",
        kind: "audience",
        name: "Stream",
        chromaKey: "#00ff00",
        muted: true,
      },
      {
        id: "stage",
        kind: "confidence",
        name: "Stage",
        showClock: false,
        showTimer: true,
        showChords: true,
        showNextLine: true,
        nextLineCount: 3,
      },
    ],
  });
  host.publish(deck, frame, new Set(), async () => undefined);
  const current = await next;
  assert.deepEqual(current.room.outputs, deck.outputs);
  assert.equal(current.frame.live.slideId, frame.live.slideId);
  host.close();
  guest.close();
});

test("a promoted presentation can advance, blank and restore without changing the source service", async () => {
  const { advanceShared } = await import("../src/slides/shared-presenter");
  const deck = structuredClone(sharedDeck(room));
  deck.items[0].slides.push({ id: "second", text: "Next line", section: "" });
  const current = { room: deck, frame, share: {} as LocalShare };
  assert.equal(advanceShared(current, "next"), current);
  const next = advanceShared(
    { ...current, frame: { ...frame, preview: 1 }, presenter: true },
    "next",
  )!;
  assert.equal(next.frame.live.slideId, "second");
  assert.equal(next.frame.preview, 1);
  const blank = advanceShared(next, "blank")!;
  assert.equal(blank.frame.live.blank, true);
  assert.equal(advanceShared(blank, "restore")!.frame.live.slideId, "second");
  assert.equal(advanceShared(next, "previous")!.frame.live.slideId, "first");
  assert.equal(frame.live.slideId, "first");
  assert.equal(
    advanceShared(next, { itemId: "missing", take: true })!.frame.live,
    next.frame.live,
  );
});

function verifiedPair(file: Blob) {
  const p = pair();
  const { host, guest, sides } = p;
  host.verified = guest.verified = host.active = guest.active = true;
  host.publish(
    sharedDeck(room),
    frame,
    new Set(["video", "live", "next"]),
    async (url) => (url === "video" ? file : new Blob([url])),
  );
  const channel = sides[1].get(2)!;
  const send = channel.send.bind(channel);
  const log: { url: string; offset: number }[] = [];
  Object.assign(channel, {
    send(data: string) {
      log.push(JSON.parse(data));
      send(data);
    },
  });
  return { ...p, log };
}
const mb = 1024 * 1024;
async function interrupt(file: Blob) {
  const { host, guest } = verifiedPair(file);
  guest.transfers.progress = () => {
    guest.close();
    host.close();
  };
  assert.equal(await guest.request("video"), undefined);
  assert.equal(guest.transfers.checkpoints.get("video")?.offset, mb);
  return guest.transfers.checkpoints;
}
test("verified transfers resume at the last complete block after reconnecting", async () => {
  const file = new Blob([new Uint8Array(mb * 2 + 31).fill(29)], {
    type: "video/mp4",
  });
  const first = await interrupt(file);
  const { guest, log } = verifiedPair(file);
  guest.transfers.checkpoints = first;
  const result = await guest.request("video");
  assert.deepEqual(
    log.map((q) => q.offset),
    [mb, 2 * mb],
  );
  assert.equal(result?.type, file.type);
  assert.deepEqual(await result?.arrayBuffer(), await file.arrayBuffer());
  assert.equal(first.size, 0);
});
test("a replacement file cannot be spliced onto an old verified prefix", async () => {
  const checkpoint = await interrupt(new Blob([new Uint8Array(mb + 80)]));
  const file = new Blob([new Uint8Array(mb + 80).fill(43)]);
  const { guest, log } = verifiedPair(file);
  guest.transfers.checkpoints = checkpoint;
  const result = await guest.request("video");
  assert.deepEqual(
    log.map((q) => q.offset),
    [mb, mb],
  );
  assert.deepEqual(await result?.arrayBuffer(), await file.arrayBuffer());
});
test("current and next slides preempt a video between blocks, obsolete files leave the queue", async () => {
  const { guest, log } = verifiedPair(new Blob([new Uint8Array(mb + 80)]));
  const pending = ["video", "removed", "next", "live"].map((url) =>
    guest.request(url),
  );
  guest.transfers.prioritize(["live", "next", "video"]);
  const files = await Promise.all(pending);
  assert.deepEqual(
    log.map((q) => q.url),
    ["video", "live", "next", "video"],
  );
  assert.equal(files[1], undefined);
  assert.equal(await files[2]?.text(), "next");
});
test("a corrupt block is retried and repeated corruption fails the file, not the presentation", async () => {
  const { guest, sides, log, failed } = verifiedPair(new Blob(["media"]));
  const channel = sides[0].get(2)!;
  const send = channel.send.bind(channel);
  Object.assign(channel, {
    send(data: string | Uint8Array<ArrayBuffer>) {
      if (typeof data === "string") send(data);
      else {
        const copy = data.slice();
        if (log.length <= 3) copy[0] ^= 1;
        send(copy);
      }
    },
  });
  assert.equal(await guest.request("video"), undefined);
  assert.equal(log.length, 3);
  assert.equal(await (await guest.request("live"))?.text(), "live");
  assert.deepEqual(failed, []);
});
test("an offline deck edit unlocks only the new presentation resources", async () => {
  const { guest, host } = verifiedPair(new Blob(["old"]));
  assert.equal(await guest.request("updated"), undefined);
  const revised = structuredClone(sharedDeck(room));
  revised.items[0].slides[0].text = "Updated";
  const received = new Promise<void>((resolve) =>
    guest.subscribe((p) => {
      if (p.room.items[0].slides[0].text === "Updated") resolve();
    }),
  );
  host.publish(
    revised,
    frame,
    new Set(["updated"]),
    async () => new Blob(["updated"]),
  );
  await received;
  assert.equal(await guest.request("video"), undefined);
  assert.equal(await (await guest.request("updated"))?.text(), "updated");
});

test("paired service edits require the matching verified permission", async () => {
  const { host, guest } = pair();
  host.active = guest.active = true;
  const h = host.collaboration,
    g = guest.collaboration;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const incoming: unknown[] = [];
  h.subscribe((update) => incoming.push(update));
  const edit = {
    service: "demo",
    change: {
      kind: "lyrics" as const,
      arrangement: "a",
      chart: "x".repeat(40000),
      key: "C" as const,
    },
  };
  g.permissions = { expires: Date.now() + 60000, songs: true, plans: true };
  g.send(edit);
  await tick();
  assert.equal(incoming.length, 0);
  h.permissions = { expires: Date.now() + 60000, songs: false, plans: true };
  g.send(edit);
  await tick();
  assert.equal(incoming.length, 0);
  const order = {
    service: "demo",
    change: { kind: "order" as const, ids: ["a", "b"] },
  };
  g.send(order);
  await tick();
  assert.deepEqual(incoming, [order]);
  h.permissions.songs = true;
  g.send(edit);
  await tick();
  assert.deepEqual(incoming, [order, edit]);
  h.permissions.expires = 1;
  g.send(order);
  await tick();
  assert.equal(incoming.length, 2);
});

test("only active controllers with a current Slides credential can exchange large editor packets", async () => {
  const { host, guest } = pair();
  host.active = guest.active = true;
  const h = host.collaboration,
    g = guest.collaboration;
  const permissions = { expires: Date.now() + 60000, plans: true, songs: true };
  g.permissions = { ...permissions, slides: true };
  h.permissions = permissions;
  const received: unknown[] = [];
  h.addEventListener("edit", (event) =>
    received.push((event as CustomEvent).detail),
  );
  const packet = { id: "request", text: "é".repeat(48000) };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  assert.equal(g.sendEdit(packet), false);
  h.supportsEditing = g.supportsEditing = true;
  g.sendEdit(packet);
  await tick();
  assert.deepEqual(received, []);
  h.permissions = { ...permissions, slides: true };
  g.sendEdit(packet);
  await tick();
  assert.deepEqual(received, [packet]);
  h.permissions.expires = 1;
  g.sendEdit(packet);
  await tick();
  assert.equal(received.length, 1);
});

test("shared song covers carry only the arrangement and image version needed to request artwork", () => {
  const song = {
    ...room.items[0],
    kind: "song",
    songId: "private",
    arrangementId: "arr",
    albumArtVersion: "art",
  };
  const [withArt, withoutArt] = sharedDeck({
    ...room,
    items: [song, { ...song, albumArtVersion: null }],
  }).items;
  assert.equal(withArt.albumArtVersion, "art");
  assert.equal(withArt.arrangementId, "arr");
  assert.equal(withArt.songId, undefined);
  assert.equal(withoutArt.arrangementId, null);
});

test("rehearsed controllers compare cached blocks and repair only mismatches", async () => {
  const data = new Uint8Array(mb * 2 + 29).fill(52);
  const file = new Blob([data], { type: "video/mp4" });
  for (const stale of [false, true]) {
    const { guest, sides, failed } = verifiedPair(file);
    const files = sides[0].get(2)!;
    const send = files.send.bind(files);
    let sent = 0;
    Object.assign(files, {
      send(payload: string | Uint8Array) {
        if (typeof payload === "string") send(payload);
        else {
          sent += payload.byteLength;
          send(payload as Uint8Array<ArrayBuffer>);
        }
      },
    });
    const cached = data.slice();
    if (stale) cached[mb + 2] = 19;
    const result = await guest.transfers.request("video", new Blob([cached]));
    assert.equal(sent, stale ? mb : 0);
    assert.deepEqual(guest.transfers.activity, {
      received: sent,
      matched: 0,
      reused: file.size - sent,
    });
    assert.deepEqual(await result?.arrayBuffer(), await file.arrayBuffer());
    assert.equal(result?.type, file.type);
    assert.deepEqual(failed, []);
  }
});

test("a cached fingerprint skips block verification across sessions, replacements still repair", async () => {
  const { trackFingerprint, fingerprintChunk } =
    await import("../src/slides/resource-fingerprint");
  const bytes = new Uint8Array(mb * 2 + 31).fill(24);
  const file = new Blob([bytes], { type: "video/mp4" });
  const cache = file.slice();
  let hostDigest = "",
    guestDigest = "";
  trackFingerprint(file, { save: async (digest) => (hostDigest = digest) });
  trackFingerprint(cache, { save: async (digest) => (guestDigest = digest) });
  const first = verifiedPair(file);
  await first.guest.transfers.request("video", cache);
  assert.equal(first.log.length, 3);
  assert.equal(hostDigest, await fingerprintChunk("", bytes.buffer));
  assert.equal(guestDigest, hostDigest);
  const reopened = file.slice(0, file.size, file.type),
    reused = cache.slice();
  trackFingerprint(reopened, { digest: hostDigest });
  trackFingerprint(reused, { digest: guestDigest });
  const next = verifiedPair(reopened);
  const result = await next.guest.transfers.request("video", reused);
  assert.equal(next.log.length, 1);
  assert.equal(result?.type, file.type);
  assert.deepEqual(await result?.arrayBuffer(), bytes.buffer);
  assert.deepEqual(next.guest.transfers.activity, {
    received: 0,
    reused: file.size,
    matched: file.size,
  });
  bytes[mb + 1]++;
  const changed = new Blob([bytes], { type: file.type });
  trackFingerprint(changed, {
    digest: await fingerprintChunk("", bytes.buffer),
  });
  const other = verifiedPair(changed);
  const repaired = await other.guest.transfers.request("video", reused);
  assert.deepEqual(await repaired?.arrayBuffer(), bytes.buffer);
  assert.equal(other.guest.transfers.activity.received, mb);
});

test("a new presentation reuses a durable verified peer video without receiving any bytes", async () => {
  const { IDBFactory } = await import("fake-indexeddb");
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  const { cachePeerAsset } = await import("../src/slides/peer-assets");
  const { cachedAsset, cachedAssetRecord } =
    await import("../src/slides/assets");
  const { blobChecksum } = await import("../src/offline/integrity");
  const url = "/api/media/assets/global-id/content";
  const grant = {
    slides: true,
    plans: false,
    songs: false,
    expires: Date.now() + 60000,
  };
  const original = new Blob([new Uint8Array(mb + 17).fill(82)], {
    type: "video/quicktime",
  });
  const first = verifiedPair(original);
  const file = (await first.guest.transfers.request("video"))!;
  assert.equal(await cachePeerAsset("user", url, file, undefined), false);
  assert.equal(await cachePeerAsset("user", url, file, grant), true);
  first.guest.close();
  first.host.close();
  const saved = await cachedAssetRecord(url);
  assert.equal(saved?.checksum, await blobChecksum(original));
  assert.equal(saved?.fingerprint?.length, 44);
  const next = verifiedPair(original);
  const reused = await next.guest.transfers.request(
    "video",
    await cachedAsset(url),
  );
  assert.equal(reused?.size, original.size);
  assert.equal(next.guest.transfers.activity.matched, original.size);
  assert.equal(next.guest.transfers.activity.received, 0);
  const other = verifiedPair(new Blob(["different"], { type: "video/mp4" }));
  assert.equal(
    await cachePeerAsset(
      "user",
      url,
      (await other.guest.transfers.request("video"))!,
      grant,
    ),
    false,
  );
  assert.equal((await cachedAsset(url))?.size, original.size);
});

test("a controller can supply a missing file while receiving another file, restricted to the deck and valid permissions", async () => {
  const { host, guest, failed } = verifiedPair(new Blob(["host content"]));
  const access = {
    slides: true,
    plans: false,
    songs: false,
    expires: Date.now() + 60_000,
  };
  host.collaboration.permissions = guest.collaboration.permissions = access;
  assert.equal(
    guest.offer(async () => new Blob(["private"])),
    undefined,
  );
  host.bidirectional = guest.bidirectional = true;
  const offered = new Promise<void>((resolve) => {
    host.onOffer = resolve;
  });
  const reads: string[] = [];
  const stop = guest.offer(async (url) => {
    reads.push(url);
    return new Blob(["guest content"]);
  });
  await offered;
  assert.equal(await host.pull("outside"), undefined);
  const [a, b] = await Promise.all([host.pull("next"), guest.request("video")]);
  assert.equal(await a?.text(), "guest content");
  assert.equal(await b?.text(), "host content");
  access.expires = 0;
  assert.equal(await host.pull("live"), undefined);
  assert.deepEqual(reads, ["next"]);
  assert.deepEqual(failed, []);
  stop?.();
  host.close();
  guest.close();
});

test("a third device's cached video fills the host cache and serves another controller without a server", async () => {
  const { IDBFactory } = await import("fake-indexeddb");
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
  const { PeerSources } = await import("../src/slides/peer-sources");
  const { cachedAsset } = await import("../src/slides/assets");
  const sources = new PeerSources("user");
  const url = "/api/media/assets/peer-only/content";
  const video = new Blob(["original video bytes"], { type: "video/mp4" });
  const first = pair(),
    second = pair();
  const connections = [first, second];
  const reads: number[] = [];
  for (const { host, guest } of connections) {
    host.active =
      guest.active =
      host.bidirectional =
      guest.bidirectional =
      host.verified =
      guest.verified =
        true;
    host.collaboration.permissions = guest.collaboration.permissions = {
      slides: true,
      songs: false,
      plans: false,
      expires: Date.now() + 10000,
    };
    host.publish(sharedDeck(room), frame, new Set([url]), async (path) =>
      sources.request(path),
    );
    const ready = new Promise<void>((resolve) => {
      host.onOffer = resolve;
    });
    guest.offer(async (path) => {
      assert.equal(path, url);
      reads.push(guest === first.guest ? 0 : 1);
      return guest === second.guest ? video : undefined;
    });
    await ready;
  }
  const cleanup = sources.connect(connections.map((c) => c.host));
  const [hostCopy, controllerCopy] = await Promise.all([
    sources.request(url),
    first.guest.request(url),
  ]);
  assert.equal(await hostCopy?.text(), "original video bytes");
  assert.equal(await controllerCopy?.text(), "original video bytes");
  assert.deepEqual(reads, [0, 1]);
  cleanup();
  for (const { host, guest } of connections) {
    host.close();
    guest.close();
  }
  assert.equal(await (await cachedAsset(url))?.text(), "original video bytes");
});

test("disconnect resolves outstanding reverse reads", async () => {
  const { host, guest } = verifiedPair(new Blob(["host"]));
  host.collaboration.permissions = guest.collaboration.permissions = {
    slides: true,
    songs: false,
    plans: false,
    expires: Date.now() + 10000,
  };
  host.bidirectional = guest.bidirectional = true;
  const ready = new Promise<void>((resolve) => {
    host.onOffer = resolve;
  });
  guest.offer(async () => undefined);
  await ready;
  const pending = host.pull("next");
  host.close();
  assert.equal(await pending, undefined);
  guest.close();
});
