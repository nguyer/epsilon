import { test } from "node:test";
import assert from "node:assert/strict";
import {
  openSlidesChannel,
  applyLive,
  applySnapshot,
  type SlideEvent,
} from "../src/slides/channel";
import {
  defaultStyle,
  type Room,
  type RecordState,
} from "@church/slides-model";
class FakeSocket {
  readyState = 0;
  sent: string[] = [];
  onopen: ((e: any) => void) | null = null;
  onmessage: ((e: any) => void) | null = null;
  onclose: ((e: any) => void) | null = null;
  onerror: ((e: any) => void) | null = null;
  send(data: string) {
    this.sent.push(data);
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
  close(code = 1000, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}
const record = (revision: number): RecordState => ({
  key: "live:service",
  revision,
  data: {
    text: `Slide ${revision}`,
    blank: false,
    style: defaultStyle,
    itemId: "item",
    slideId: "slide",
  },
  updatedBy: "operator",
  updatedAt: "",
});
const room = (revision: number): Room => ({
  service: { id: "service", title: "Service", revision: 1, archivedAt: null },
  items: [],
  live: record(revision),
  peers: [],
});
function setup(role: "controller" | "audience" | "confidence" = "controller") {
  const sockets: FakeSocket[] = [],
    events: SlideEvent[] = [],
    status: boolean[] = [],
    errors: string[] = [],
    timers: { callback: () => void; ms: number }[] = [];
  const channel = openSlidesChannel(
    {
      subscription:
        role === "controller"
          ? {
              role,
              serviceId: "service",
              token: "private-token",
              clientId: "tab",
            }
          : { role, serviceId: "service" },
      event: (e) => events.push(e),
      status: (c) => status.push(c),
      error: (e) => errors.push(e),
    },
    {
      url: "ws://local/api/slides/socket",
      socket: (url) => {
        assert.equal(url.includes("private-token"), false);
        const socket = new FakeSocket();
        sockets.push(socket);
        return socket as unknown as WebSocket;
      },
      schedule: (callback, ms) => {
        const timer = { callback, ms };
        timers.push(timer);
        return timer as unknown as ReturnType<typeof setTimeout>;
      },
      cancel: (timer) => {
        const index = timers.indexOf(
          timer as unknown as (typeof timers)[number],
        );
        if (index >= 0) timers.splice(index, 1);
      },
    },
  );
  return { channel, sockets, events, status, errors, timers };
}
test("healthy slides channels push changes and presence without polling timers", () => {
  const t = setup(),
    socket = t.sockets[0];
  socket.open();
  assert.equal(JSON.parse(socket.sent[0]).token, "private-token");
  socket.receive({ type: "snapshot", services: [], room: room(0) });
  assert.equal(t.status.at(-1), true);
  assert.equal(t.timers.length, 0);
  t.channel.presence({ target: "Editing lyrics", draft: "2 lines" });
  t.channel.presence({ target: "Editing lyrics", draft: "2 lines" });
  assert.equal(
    socket.sent.filter((data) => JSON.parse(data).type === "presence").length,
    2,
  );
  socket.receive({ type: "live", serviceId: "service", record: record(2) });
  socket.receive({ type: "snapshot", services: [], room: room(1) });
  const snapshot = t.events.at(-1);
  assert.equal(snapshot?.type, "snapshot");
  if (snapshot?.type === "snapshot")
    assert.equal(snapshot.room?.live.revision, 2);
  assert.equal(t.timers.length, 0);
  t.channel.close();
  assert.equal(t.timers.length, 0);
});
test("a dropped channel reconnects, resubscribes and ignores events from the old socket", () => {
  const t = setup(),
    first = t.sockets[0];
  first.open();
  first.receive({ type: "snapshot", services: [], room: room(1) });
  first.close(1006);
  assert.equal(t.status.at(-1), false);
  assert.equal(t.timers[0].ms, 500);
  t.timers.shift()!.callback();
  const second = t.sockets[1];
  second.open();
  assert.equal(JSON.parse(second.sent[0]).type, "subscribe");
  const count = t.events.length;
  first.receive({ type: "live", serviceId: "service", record: record(999) });
  assert.equal(t.events.length, count);
  second.receive({ type: "snapshot", services: [], room: room(7) });
  assert.equal(t.status.at(-1), true);
  second.close(4401, "Session expired");
  assert.equal(t.timers.length, 0);
  assert.equal(t.errors.at(-1), "Session expired");
  t.channel.close();
});
test("audience updates are monotonic and disconnects retain the last emitted slide", () => {
  const t = setup("audience"),
    socket = t.sockets[0];
  socket.open();
  for (const revision of [4, 3, 5])
    socket.receive({
      type: "output",
      serviceId: "service",
      revision,
      output: record(revision).data,
    });
  assert.deepEqual(
    t.events.map((e) => (e.type === "output" ? e.revision : null)),
    [4, 5],
  );
  socket.close(1006);
  assert.equal(t.events.length, 2);
  t.channel.close();
  assert.equal(t.timers.length, 0);
});
test("late snapshots and HTTP acknowledgements never roll live output backwards", () => {
  const current = room(5),
    incoming = room(3);
  incoming.service.title = "Changed title";
  assert.equal(applyLive(current, record(4)), current);
  const merged = applySnapshot(current, incoming)!;
  assert.equal(merged.live.revision, 5);
  assert.equal(merged.service.title, "Changed title");
  assert.equal(applySnapshot(current, null), null);
});

test("a stale snapshot cannot restore a removed slide audio track", () => {
  const current = room(3),
    incoming = room(3);
  const entry: Room["items"][number] = {
    id: "item",
    title: "Welcome",
    kind: "other",
    arrangementId: null,
    sourceHash: "",
    lines: [],
    warnings: [],
    record: record(0),
    slides: [],
    style: defaultStyle,
  };
  const removed = { playlist: [], fadeSeconds: 0 };
  const restored = {
    playlist: [{ source: "media" as const, id: "track" }],
    fadeSeconds: 0,
  };
  current.items = [{ ...entry, audioRevision: 2, audioActions: removed }];
  incoming.items = [{ ...entry, audioRevision: 1, audioActions: restored }];
  assert.deepEqual(
    applySnapshot(current, incoming)?.items[0].audioActions,
    removed,
  );
  incoming.items[0].audioRevision = 3;
  assert.deepEqual(
    applySnapshot(current, incoming)?.items[0].audioActions,
    restored,
  );
});
test("service changes reuse one socket, reject stale updates and reconnect to the latest service", () => {
  const t = setup(),
    socket = t.sockets[0];
  socket.open();
  socket.receive({ type: "snapshot", services: [], room: room(10) });
  t.channel.selectService("next");
  assert.equal(t.sockets.length, 1);
  assert.equal(t.status.at(-1), false);
  assert.deepEqual(JSON.parse(socket.sent.at(-1)!), {
    type: "select-service",
    serviceId: "next",
  });
  const count = t.events.length;
  socket.receive({ type: "snapshot", services: [], room: room(11) });
  socket.receive({ type: "live", serviceId: "service", record: record(999) });
  socket.receive({ type: "presence", serviceId: "service", peers: [] });
  assert.equal(t.events.length, count);
  const next = {
    ...room(1),
    service: { ...room(1).service, id: "next" },
    live: { ...record(1), key: "live:next" },
  };
  socket.receive({ type: "snapshot", services: [], room: next });
  assert.equal(t.status.at(-1), true);
  assert.equal((t.events.at(-1) as any).room.live.revision, 1);
  const sent = socket.sent.length;
  t.channel.selectService("next");
  assert.equal(socket.sent.length, sent);
  socket.close(1006);
  t.timers.shift()!.callback();
  t.sockets[1].open();
  assert.equal(JSON.parse(t.sockets[1].sent[0]).serviceId, "next");
  t.channel.close();
});
test("changing services before socket open subscribes directly to the latest choice", () => {
  const t = setup();
  t.channel.selectService("next");
  assert.equal(t.sockets[0].sent.length, 0);
  t.sockets[0].open();
  assert.equal(JSON.parse(t.sockets[0].sent[0]).serviceId, "next");
  t.channel.close();
  const audience = setup("audience");
  audience.channel.selectService("other");
  audience.sockets[0].open();
  assert.equal(JSON.parse(audience.sockets[0].sent[0]).serviceId, "service");
  audience.channel.close();
});

test("late service-mutation responses cannot restore an old order but can carry newer live output", () => {
  const current = room(3),
    incoming = room(4);
  current.service.revision = 5;
  incoming.service.revision = 4;
  current.items = [{ id: "remaining" } as any];
  incoming.items = [{ id: "removed" } as any];
  const result = applySnapshot(current, incoming)!;
  assert.deepEqual(
    result.items.map((i) => i.id),
    ["remaining"],
  );
  assert.equal(result.service.revision, 5);
  assert.equal(result.live.revision, 4);
});

test("confidence monitor channels accept only their own ordered output stream", () => {
  const t = setup("confidence"),
    socket = t.sockets[0];
  socket.open();
  const output = { lines: [], nextLine: "", itemStartedAt: null };
  socket.receive({
    type: "output",
    serviceId: "service",
    revision: 999,
    output: {},
  });
  assert.equal(t.events.length, 0);
  for (const revision of [3, 2, 4])
    socket.receive({
      type: "confidence",
      serviceId: "service",
      revision,
      output,
    });
  socket.receive({
    type: "confidence",
    serviceId: "other",
    revision: 9,
    output,
  });
  assert.deepEqual(
    t.events.map((e) => (e as any).revision),
    [3, 4],
  );
  assert.equal(t.status.at(-1), true);
  t.channel.close();
});
