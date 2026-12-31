import Fastify from "fastify";
import { slidesRealtime } from "../src/modules/slides-realtime.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { inArray } from "drizzle-orm";
import {
  connect,
  songs,
  services,
  slideRecords,
  slideTimings,
  slideOperators,
} from "@church/database";
import { defaultStyle } from "@church/slides-model";
import { buildApp } from "./auth-fixture.js";
class Inbox {
  events: any[] = [];
  waiters: {
    predicate: (e: any) => boolean;
    resolve: (e: any) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }[] = [];
  constructor(public socket: WebSocket) {
    socket.on("error", () => {});
    socket.on("message", (raw) => {
      const event = JSON.parse(raw.toString());
      this.events.push(event);
      for (const waiter of [...this.waiters])
        if (waiter.predicate(event)) {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          clearTimeout(waiter.timer);
          waiter.resolve(event);
        }
    });
  }
  wait(predicate: (e: any) => boolean) {
    return new Promise<any>((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          reject(new Error("Expected WebSocket update did not arrive"));
        }, 3000),
      };
      this.waiters.push(waiter);
    });
  }
  send(data: unknown) {
    this.socket.send(JSON.stringify(data));
  }
  close() {
    this.socket.terminate();
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Test socket disposed"));
    }
    this.waiters = [];
  }
}
test(
  "WebSockets push live, edits, catalog and presence through the device proxy, with safe reconnect and auth",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const connection = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "slides-ws-"));
    let app = await buildApp(connection.db, dir);
    const ids: string[] = [],
      serviceIds: string[] = [],
      names: string[] = [],
      keys: string[] = [],
      sockets: Inbox[] = [];
    const { createDevicePreview } = await import(
      new URL("../../../scripts/device-preview.mjs", import.meta.url).href
    );
    let proxy: any;
    async function call(
      method: any,
      url: string,
      payload?: unknown,
      token?: string,
    ) {
      return app.inject({
        method,
        url,
        payload: payload as any,
        headers: token ? { authorization: "Bearer " + token } : {},
      });
    }
    async function attach(url: string, subscription: unknown) {
      const socket = new WebSocket(url),
        inbox = new Inbox(socket);
      sockets.push(inbox);
      await once(socket, "open");
      const first = inbox.wait((e) =>
        ["snapshot", "output", "error"].includes(e.type),
      );
      inbox.send({ type: "subscribe", ...(subscription as object) });
      return { inbox, event: await first };
    }
    try {
      const tokens: string[] = [];
      for (let i = 0; i < 2; i++) {
        const name = "ws-" + randomUUID().slice(0, 12);
        names.push(name);
        const res = await call("POST", "/api/slides/auth/register", {
          name,
          password: "temporary-test-password",
        });
        assert.equal(res.statusCode, 201);
        tokens.push(res.json().token);
      }
      const song = (
        await call("POST", "/api/songs", { title: "WebSocket fixture" })
      ).json();
      ids.push(song.id);
      const arr = (
        await call("POST", `/api/songs/${song.id}/arrangements`, {
          name: "Test",
          musicalKey: "C",
          chart: "[C]One\nTwo\nThree",
        })
      ).json();
      keys.push(`song:${arr.id}`);
      const sheet = {
        arrangementId: arr.id,
        musicalKey: "C",
        trackId: "multitrack:C",
        markers: [{ ms: 1000, line: 0, text: "One" }],
      };
      await connection.db
        .insert(slideTimings)
        .values({ ...sheet, revision: 1 });
      let plan = (
        await call("POST", "/api/services", {
          title: "Socket service",
          serviceDate: "2026-11-22",
        })
      ).json();
      serviceIds.push(plan.id);
      keys.push(`live:${plan.id}`);
      plan = (
        await call("POST", `/api/services/${plan.id}/items`, {
          revision: plan.revision,
          item: { kind: "song", arrangementId: arr.id },
        })
      ).json();
      await app.listen({ port: 0, host: "127.0.0.1" });
      const address = app.server.address() as { port: number };
      const direct = `ws://127.0.0.1:${address.port}/api/slides/socket`;
      proxy = createDevicePreview({
        upstream: `http://127.0.0.1:${address.port}`,
      });
      proxy.listen(0, "127.0.0.1");
      await once(proxy, "listening");
      const proxied = `ws://127.0.0.1:${proxy.address().port}/api/slides/socket`;
      const { inbox: a, event: first } = await attach(direct, {
        role: "controller",
        serviceId: plan.id,
        token: tokens[0],
        clientId: "one",
      });
      const { inbox: b } = await attach(proxied, {
        role: "controller",
        serviceId: plan.id,
        token: tokens[1],
        clientId: "two",
      });
      const { inbox: audience, event: initial } = await attach(proxied, {
        role: "audience",
        serviceId: plan.id,
      });
      assert.equal(initial.output.blank, true);
      const presence = a.wait(
        (e) =>
          e.type === "presence" &&
          e.peers.some(
            (p: any) => p.clientId === "two" && p.draft === "New draft",
          ),
      );
      b.send({ type: "presence", target: "Editing song", draft: "New draft" });
      assert.equal((await presence).peers.length, 2);
      assert.deepEqual(first.room.trackTimings, [sheet]);
      const item = first.room.items[0];
      const base = `/api/slides/services/${plan.id}`;
      const audienceLive = audience.wait(
          (e) => e.type === "output" && e.revision === 1,
        ),
        controllerLive = b.wait(
          (e) => e.type === "live" && e.record.revision === 1,
        );
      const started = performance.now();
      const accepted = a.wait(
        (e) => e.type === "cue-result" && e.requestId === 1,
      );
      const cue = {
        revision: 0,
        itemId: item.id,
        slideId: item.slides[0].id,
        itemRevision: 0,
        sourceHash: item.sourceHash,
      };
      a.send({ type: "take-live", requestId: 1, cue });
      assert.equal((await accepted).record.revision, 1);
      const rejected = a.wait(
        (e) => e.type === "cue-result" && e.requestId === 2,
      );
      a.send({ type: "take-live", requestId: 2, cue });
      assert.equal(typeof (await rejected).error, "string");
      assert.equal((await audienceLive).output.text, "One\nTwo\nThree");
      assert.equal((await controllerLive).originClientId, "one");
      console.log(
        `Live WebSocket update (LAN proxy): ${Math.round(performance.now() - started)} ms`,
      );
      const formatA = a.wait(
          (e) =>
            e.type === "snapshot" && e.room?.items[0].style.linesPerSlide === 1,
        ),
        formatB = b.wait(
          (e) =>
            e.type === "snapshot" && e.room?.items[0].style.linesPerSlide === 1,
        );
      const concurrent = await Promise.all(
        tokens.map((token) =>
          call(
            "PUT",
            `${base}/items/${item.id}`,
            {
              revision: 0,
              sourceHash: item.sourceHash,
              data: { ...defaultStyle, linesPerSlide: 1 },
            },
            token,
          ),
        ),
      );
      assert.deepEqual(concurrent.map((r) => r.statusCode).sort(), [200, 409]);
      await formatA;
      await formatB;
      assert.ok(
        audience.events.every((e) => ["output", "resources"].includes(e.type)),
      );
      assert.ok(
        audience.events.some(
          (e) => e.type === "resources" && e.resources[0].id === item.id,
        ),
      );
      assert.equal(
        audience.events.filter((e) => e.type === "output").at(-1).output.text,
        "One\nTwo\nThree",
      );
      const library = b.wait(
        (e) =>
          e.type === "snapshot" &&
          e.room?.items[0].lines[0]?.text === "Updated lyrics",
      );
      await call("PUT", `/api/arrangements/${arr.id}`, {
        name: "Test",
        musicalKey: "C",
        chart: "[G]Updated lyrics",
      });
      await library;
      const catalog = a.wait(
        (e) =>
          e.type === "snapshot" &&
          e.services.some((s: any) => s.title === "Added service"),
      );
      const added = (
        await call("POST", "/api/services", {
          title: "Added service",
          serviceDate: "2026-11-29",
        })
      ).json();
      serviceIds.push(added.id);
      await catalog;
      const reordered = b.wait(
        (e) => e.type === "snapshot" && e.room?.items.length === 2,
      );
      const updated = (
        await call("POST", `/api/services/${plan.id}/items`, {
          revision: plan.revision,
          item: { kind: "prayer", title: "Prayer" },
        })
      ).json();
      assert.equal(updated.items.length, 2);
      await reordered;
      const otherAudience = await attach(proxied, {
        role: "audience",
        serviceId: added.id,
      });
      assert.equal(otherAudience.event.output.blank, true);
      const leave = a.wait(
        (e) =>
          e.type === "presence" &&
          !e.peers.some((p: any) => p.clientId === "two"),
      );
      b.socket.terminate();
      await leave;
      const black = audience.wait(
        (e) => e.type === "output" && e.revision === 2 && e.output.blank,
      );
      await call(
        "PUT",
        base + "/live",
        { revision: 1, blank: true },
        tokens[0],
      );
      await black;
      assert.equal(
        otherAudience.inbox.events.filter((e) => e.type === "output").length,
        1,
        "Other services must not receive this service’s live updates",
      );
      const bad = await attach(direct, {
        role: "controller",
        serviceId: plan.id,
        token: "invalid",
        clientId: "bad",
      });
      assert.equal(bad.event.type, "error");
      assert.ok(!bad.inbox.events.some((e) => e.type === "snapshot"));
      // Charts-only users can find a host but cannot advertise or control a service.
      await connection.db
        .update(slideOperators)
        .set({ userType: "User", appAccess: ["charts"] })
        .where(inArray(slideOperators.name, [names[1]]));
      const music = new Inbox(new WebSocket(direct));
      sockets.push(music);
      await once(music.socket, "open");
      const directory = music.wait(
        (e) => e.action === "hosts" || e.type === "error",
      );
      music.send({
        type: "subscribe",
        role: "discovery",
        serviceId: null,
        token: tokens[1],
      });
      music.send({ action: "search" });
      assert.equal((await directory).action, "hosts");
      const denied = music.wait((e) => e.type === "error");
      music.send({ action: "host", value: randomUUID() });
      await denied;
      const controller = await attach(direct, {
        role: "controller",
        serviceId: plan.id,
        token: tokens[1],
        clientId: "music",
      });
      assert.equal(controller.event.type, "error");
      const revoke = once(a.socket, "close");
      await call("POST", "/api/slides/auth/logout", undefined, tokens[0]);
      assert.equal((await revoke)[0], 4401);
      const originStatus = await new Promise<number>((resolve, reject) => {
        const ws = new WebSocket(direct, {
          origin: "http://untrusted.example",
        });
        ws.on("error", () => {});
        ws.on("unexpected-response", (_req, res) => {
          res.resume();
          ws.terminate();
          resolve(res.statusCode!);
        });
        ws.on("open", () => reject(new Error("Bad origin accepted")));
      });
      assert.equal(originStatus, 403);
      for (const [url, headers, expected] of [
        [proxied, { origin: "http://untrusted.example" }, 403],
        [proxied.replace("/api/slides/socket", "/api/private/socket"), {}, 404],
      ] as const) {
        const status = await new Promise<number>((resolve, reject) => {
          const ws = new WebSocket(url, headers);
          ws.on("error", () => {});
          ws.on("unexpected-response", (_req, res) => {
            res.resume();
            ws.terminate();
            resolve(res.statusCode!);
          });
          ws.on("open", () =>
            reject(new Error("Unauthorized upgrade accepted")),
          );
        });
        assert.equal(status, expected);
      }

      const audienceDenied = audience.wait((e) => e.type === "error");
      audience.send({ type: "presence", target: "Unauthorized", draft: "No" });
      await audienceDenied;
      await app.close();
      app = await buildApp(connection.db, dir);
      await app.listen({ port: 0, host: "127.0.0.1" });
      const nextAddress = app.server.address() as { port: number };
      const reconnect = await attach(
        `ws://127.0.0.1:${nextAddress.port}/api/slides/socket`,
        { role: "audience", serviceId: plan.id },
      );
      assert.equal(reconnect.event.revision, 2);
      assert.equal(reconnect.event.output.blank, true);
    } finally {
      for (const inbox of sockets) inbox.close();
      if (proxy) await new Promise<void>((resolve) => proxy.close(resolve));
      await app.close();
      if (keys.length)
        await connection.db
          .delete(slideRecords)
          .where(inArray(slideRecords.key, keys));
      if (serviceIds.length)
        await connection.db
          .delete(services)
          .where(inArray(services.id, serviceIds));
      if (ids.length)
        await connection.db.delete(songs).where(inArray(songs.id, ids));
      if (names.length)
        await connection.db
          .delete(slideOperators)
          .where(inArray(slideOperators.name, names));
      await connection.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);

test("authenticated controllers switch services on one connection without leaking old live updates", async () => {
  const app = Fastify(),
    a = randomUUID(),
    b = randomUUID();
  let authentications = 0;
  const room = (id: string) => ({
    service: { id, title: id, revision: 1, archivedAt: null },
    items: [],
    live: {
      key: `live:${id}`,
      revision: 0,
      data: {
        itemId: null,
        slideId: null,
        text: "",
        style: defaultStyle,
        blank: true,
      },
      updatedBy: "test",
      updatedAt: "",
    },
    peers: [],
  });
  const realtime = slidesRealtime(app, {
    takeLive: async () => {
      throw new Error("Unexpected live cue");
    },
    authenticate: async () => {
      authentications++;
      return {
        id: "operator",
        name: "Operator",
        expiresAt: new Date(Date.now() + 60000),
      };
    },
    catalog: async () => [],
    room: async (id) => room(id),
    output: async () => ({ revision: 0, output: room(a).live.data }),
  });
  let inbox: Inbox | undefined;
  let rival: Inbox | undefined;
  try {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address() as any;
    const ws = new WebSocket(
      `ws://127.0.0.1:${address.port}/api/slides/socket`,
    );
    inbox = new Inbox(ws);
    await once(ws, "open");
    let snapshot = inbox.wait((e) => e.type === "snapshot");
    inbox.send({
      type: "subscribe",
      role: "controller",
      serviceId: a,
      token: "test-token",
      clientId: "tab",
    });
    assert.equal((await snapshot).room.service.id, a);
    rival = new Inbox(new WebSocket(ws.url));
    await once(rival.socket, "open");
    const rivalReady = rival.wait((e) => e.type === "snapshot");
    rival.send({
      type: "subscribe",
      role: "controller",
      serviceId: a,
      token: "test-token",
      clientId: "rival",
    });
    await rivalReady;
    const claimed = rival.wait(
      (e) => e.type === "presence" && e.audioDevice?.clientId === "tab",
    );
    inbox.send({ type: "audio-device", serviceId: a, active: true });
    await claimed;
    const refused = rival.wait(
      (e) => e.type === "presence" && e.audioDevice?.clientId === "tab",
    );
    rival.send({ type: "audio-device", serviceId: a, active: true });
    await refused;
    const released = rival.wait(
      (e) => e.type === "presence" && e.audioDevice === null,
    );
    const start = performance.now();
    snapshot = inbox.wait(
      (e) => e.type === "snapshot" && e.room?.service.id === b,
    );
    inbox.send({ type: "select-service", serviceId: b });
    await snapshot;
    await released;
    const claimedByRival = rival.wait(
      (e) => e.type === "presence" && e.audioDevice?.clientId === "rival",
    );
    rival.send({ type: "audio-device", serviceId: a, active: true });
    await claimedByRival;
    console.log(
      `Service switch on existing socket: ${Math.round(performance.now() - start)} ms`,
    );
    assert.equal(authentications, 2);
    assert.equal(ws.readyState, WebSocket.OPEN);
    assert.equal(realtime.peers(a).length, 1);
    assert.equal(realtime.peers(b).length, 1);
    const next = inbox.wait((e) => e.type === "live" && e.serviceId === b);
    realtime.live(a, { ...room(a).live, revision: 99 });
    realtime.live(b, { ...room(b).live, revision: 1 });
    await next;
    assert.equal(
      inbox.events.some((e) => e.type === "live" && e.serviceId === a),
      false,
    );
    snapshot = inbox.wait(
      (e) => e.type === "snapshot" && e.room?.service.id === a,
    );
    inbox.send({ type: "select-service", serviceId: a });
    await snapshot;
    assert.equal(authentications, 2);
  } finally {
    inbox?.close();
    rival?.close();
    await app.close();
  }
});

test("a remembered controller session stays connected and logout still closes its socket", async () => {
  const app = Fastify(),
    serviceId = randomUUID();
  const room = {
    service: {
      id: serviceId,
      title: "Remembered service",
      revision: 1,
      archivedAt: null,
    },
    items: [],
    live: {
      key: `live:${serviceId}`,
      revision: 0,
      data: {
        itemId: null,
        slideId: null,
        text: "",
        style: defaultStyle,
        blank: true,
      },
      updatedBy: "test",
      updatedAt: "",
    },
    peers: [],
  };
  const realtime = slidesRealtime(app, {
    takeLive: async () => {
      throw new Error("Unexpected live cue");
    },
    authenticate: async () => ({
      id: "remembered-user",
      name: "Remembered user",
      expiresAt: new Date(Date.now() + 30 * 24 * 3600000),
    }),
    catalog: async () => [],
    room: async () => room,
    output: async () => ({ revision: 0, output: room.live.data }),
  });
  let inbox: Inbox | undefined;
  try {
    await app.listen({ host: "127.0.0.1", port: 0 });
    const { port } = app.server.address() as { port: number };
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/slides/socket`);
    inbox = new Inbox(socket);
    await once(socket, "open");
    const snapshot = inbox.wait((e) => e.type === "snapshot");
    inbox.send({
      type: "subscribe",
      role: "controller",
      serviceId,
      token: "remembered-fixture-token",
      clientId: "remembered-tab",
    });
    await snapshot;
    // An overflowing Node timer fires in 1 ms; allow it to run before checking the connection.
    await new Promise((done) => setTimeout(done, 30));
    assert.equal(socket.readyState, WebSocket.OPEN);
    const presence = inbox.wait(
      (e) =>
        e.type === "presence" &&
        e.peers.some((p: any) => p.target === "Still connected"),
    );
    inbox.send({ type: "presence", target: "Still connected", draft: "" });
    await presence;
    const closed = once(socket, "close");
    realtime.revokeUser("remembered-user");
    assert.equal((await closed)[0], 4401);
  } finally {
    inbox?.close();
    await app.close();
  }
});

test(
  "one server timer drives live slide loops and exit across connected outputs",
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async () => {
    const connection = connect(process.env.TEST_DATABASE_URL!);
    const dir = await mkdtemp(join(tmpdir(), "slides-timing-"));
    const app = await buildApp(connection.db, dir);
    const name = "timing-" + randomUUID().slice(0, 12);
    const keys: string[] = [];
    let serviceId: string | undefined;
    let audience: Inbox | undefined;
    try {
      const login = await app.inject({
        method: "POST",
        url: "/api/slides/auth/register",
        payload: { name, password: "temporary-test-password" },
      });
      const headers = { authorization: "Bearer " + login.json().token };
      const created = await app.inject({
        method: "POST",
        url: "/api/services",
        headers,
        payload: {
          title: "Timing fixture",
          serviceDate: "2026-11-22",
          startTime: "10:30",
        },
      });
      assert.equal(created.statusCode, 201, created.body);
      const plan = created.json();
      serviceId = plan.id;
      const added = await app.inject({
        method: "POST",
        url: "/api/services/" + serviceId + "/items",
        headers,
        payload: {
          revision: plan.revision,
          item: { kind: "other", title: "Announcements" },
        },
      });
      assert.equal(added.statusCode, 201, added.body);
      const itemId = added.json().items[0].id;
      const base = "/api/slides/services/" + serviceId;
      keys.push("live:" + serviceId, "item:" + itemId, "audio:" + itemId);
      const [first, last, exit] = [randomUUID(), randomUUID(), randomUUID()];
      const document = await app.inject({
        method: "PUT",
        url: base + "/items/" + itemId,
        headers,
        payload: {
          revision: 0,
          sourceHash: "",
          data: {
            style: defaultStyle,
            slides: [first, last, exit].map((id) => ({ id, text: id })),
          },
        },
      });
      assert.equal(document.statusCode, 200, document.body);
      const actions = await app.inject({
        method: "PUT",
        url: base + "/items/" + itemId + "/audio-actions",
        headers,
        payload: {
          revision: 0,
          data: {
            playlist: [],
            fadeSeconds: 0,
            timing: { slides: {}, loop: { first, last, seconds: 1 } },
          },
        },
      });
      assert.equal(actions.statusCode, 200, actions.body);
      const room = (
        await app.inject({ method: "GET", url: base, headers })
      ).json();
      assert.ok(room.service.startsAt);
      const address = await app.listen({ port: 0, host: "127.0.0.1" });
      audience = new Inbox(
        new WebSocket(address.replace("http:", "ws:") + "/api/slides/socket"),
      );
      await once(audience.socket, "open");
      const ready = audience.wait((event) => event.type === "output");
      audience.send({ type: "subscribe", role: "audience", serviceId });
      await ready;
      const looped = audience.wait(
        (event) =>
          event.type === "output" &&
          event.output.slideId === first &&
          event.revision === 2,
      );
      const live = await app.inject({
        method: "PUT",
        url: base + "/live",
        headers,
        payload: {
          revision: 0,
          itemId,
          slideId: last,
          itemRevision: document.json().revision,
          sourceHash: room.items[0].sourceHash,
        },
      });
      assert.equal(live.statusCode, 200, live.body);
      assert.equal((await looped).output.automation.loop.position, 1);
      const left = await app.inject({
        method: "PUT",
        url: base + "/live",
        headers,
        payload: { revision: 2, automation: "exit-loop" },
      });
      assert.equal(left.statusCode, 200, left.body);
      assert.equal(left.json().data.slideId, exit);
      await new Promise((resolve) => setTimeout(resolve, 1150));
      const final = (
        await app.inject({ method: "GET", url: base, headers })
      ).json();
      assert.equal(final.live.revision, 3);
      assert.equal(final.live.data.slideId, exit);
    } finally {
      audience?.close();
      await app.close();
      if (keys.length)
        await connection.db
          .delete(slideRecords)
          .where(inArray(slideRecords.key, keys));
      if (serviceId)
        await connection.db
          .delete(services)
          .where(inArray(services.id, [serviceId]));
      await connection.db
        .delete(slideOperators)
        .where(inArray(slideOperators.name, [name]));
      await connection.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
