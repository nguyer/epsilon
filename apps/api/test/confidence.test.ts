import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { eq } from "drizzle-orm";
import {
  connect,
  services,
  songs,
  slideRecords,
  slideOperators,
} from "@church/database";
import { buildApp } from "./auth-fixture.js";
test(
  "confidence output snapshots chords/cues/timing, streams separately, survives reconnect and rejects commands",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const c = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "confidence-")),
      app = await buildApp(c.db, dir),
      name = "confidence-" + randomUUID().slice(0, 8);
    let token = "",
      serviceId = "",
      songId = "";
    const sockets: WebSocket[] = [];
    async function call(method: any, url: string, payload?: unknown) {
      const res = await app.inject({
        method,
        url,
        payload: payload as any,
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      assert.ok(res.statusCode < 400, res.body);
      return res.json();
    }
    async function attach(role: "confidence" | "audience") {
      const address = app.server.address() as any,
        socket = new WebSocket(
          `ws://127.0.0.1:${address.port}/api/slides/socket`,
        );
      sockets.push(socket);
      socket.on("error", () => {});
      await once(socket, "open");
      const event = once(socket, "message");
      socket.send(JSON.stringify({ type: "subscribe", role, serviceId }));
      return { socket, event: JSON.parse(String((await event)[0])) };
    }
    try {
      token = (
        await call("POST", "/api/slides/auth/register", {
          name,
          password: "temporary-confidence",
        })
      ).token;
      songId = (
        await call("POST", "/api/songs", { title: "Confidence fixture" })
      ).id;
      const arr = await call("POST", `/api/songs/${songId}/arrangements`, {
        name: "Original",
        musicalKey: "C",
        chart:
          "{sov:Verse}\n[C] We [G]sing\n[F]Together\n{eov}\n{soc:Chorus}\n[Am]Always\n{eoc}",
      });
      let plan = await call("POST", "/api/services", {
        title: "Confidence fixture",
        serviceDate: "2026-11-22",
      });
      serviceId = plan.id;
      for (const item of [
        { kind: "song", arrangementId: arr.id },
        { kind: "other", title: "Divider" },
        { kind: "prayer", title: "Prayer" },
      ])
        plan = await call("POST", `/api/services/${serviceId}/items`, {
          revision: plan.revision,
          item,
        });
      const base = `/api/slides/services/${serviceId}`,
        room = await call("GET", base),
        item = room.items[0],
        prayer = room.items[2];
      await call("PUT", base + `/items/${prayer.id}`, {
        revision: 0,
        sourceHash: prayer.sourceHash,
        data: {
          style: prayer.style,
          slides: [{ id: randomUUID(), text: "Let us pray\nTogether" }],
        },
      });
      await app.listen({ host: "127.0.0.1", port: 0 });
      const stage = await attach("confidence"),
        audience = await attach("audience");
      assert.equal(stage.event.type, "confidence");
      assert.deepEqual(stage.event.output.lines, []);
      assert.equal("confidence" in audience.event.output, false);
      let stageMessage = once(stage.socket, "message");
      const first = await call("PUT", base + "/live", {
        revision: 0,
        itemId: item.id,
        slideId: item.slides[0].id,
        itemRevision: item.record.revision,
        sourceHash: item.sourceHash,
      });
      const firstEvent = JSON.parse(String((await stageMessage)[0]));
      assert.equal(firstEvent.type, "confidence");
      assert.equal(firstEvent.output.nextLine, "Always");
      assert.deepEqual(firstEvent.output.nextChords, [
        { column: 0, chord: "Am" },
      ]);
      assert.equal(first.data.text.startsWith("We sing"), true);
      assert.deepEqual(firstEvent.output.lines[0], {
        text: " We sing",
        chords: [
          { column: 0, chord: "C" },
          { column: 4, chord: "G" },
        ],
      });
      // Editing only the next cue's chords must push an update at the same live revision.
      let cueChordMessage = once(stage.socket, "message");
      await call("PUT", `/api/arrangements/${arr.id}`, {
        name: arr.name,
        musicalKey: arr.musicalKey,
        chart: arr.chart.replace("[Am]Always", "[Dm]Always"),
      });
      const chordCue = JSON.parse(String((await cueChordMessage)[0]));
      assert.equal(chordCue.output.nextLine, "Always");
      assert.equal(chordCue.output.nextChords[0].chord, "Dm");
      assert.equal(chordCue.output.lines[0].chords[0].chord, "C");
      cueChordMessage = once(stage.socket, "message");
      await call("PUT", `/api/arrangements/${arr.id}`, {
        name: arr.name,
        musicalKey: arr.musicalKey,
        chart: arr.chart,
      });
      assert.equal(
        JSON.parse(String((await cueChordMessage)[0])).output.nextChords[0]
          .chord,
        "Am",
      );
      const started = firstEvent.output.itemStartedAt;
      assert.ok(Number.isFinite(Date.parse(started)));
      stageMessage = once(stage.socket, "message");
      const second = await call("PUT", base + "/live", {
        revision: first.revision,
        itemId: item.id,
        slideId: item.slides[1].id,
        itemRevision: item.record.revision,
        sourceHash: item.sourceHash,
      });
      const secondEvent = JSON.parse(String((await stageMessage)[0]));
      assert.equal(secondEvent.output.itemStartedAt, started);
      assert.equal(secondEvent.output.nextLine, "Let us pray");
      assert.deepEqual(secondEvent.output.nextLines, [
        { text: "Let us pray", chords: [] },
        { text: "Together", chords: [] },
      ]);
      stageMessage = once(stage.socket, "message");
      await call("PUT", base + `/items/${prayer.id}`, {
        revision: 1,
        sourceHash: prayer.sourceHash,
        data: {
          style: prayer.style,
          slides: [{ id: randomUUID(), text: "Let us pray\nTogether now" }],
        },
      });
      const laterLine = JSON.parse(String((await stageMessage)[0]));
      assert.equal(laterLine.revision, secondEvent.revision);
      assert.equal(laterLine.output.nextLine, secondEvent.output.nextLine);
      assert.equal(laterLine.output.nextLines[1].text, "Together now");
      stageMessage = once(stage.socket, "message");
      await call("PUT", base + `/items/${prayer.id}`, {
        revision: 2,
        sourceHash: prayer.sourceHash,
        data: {
          style: {
            ...prayer.style,
            contentTransition: "cut",
            backgroundTransition: "fade-through",
            backgroundTransitionMs: 1800,
          },
          slides: [{ id: randomUUID(), text: "Updated prayer cue" }],
        },
      });
      const cueUpdate = JSON.parse(String((await stageMessage)[0]));
      assert.equal(cueUpdate.output.nextLine, "Updated prayer cue");
      assert.equal(cueUpdate.output.lines[0].text, "Always");
      assert.equal(cueUpdate.output.itemStartedAt, started);

      stageMessage = once(stage.socket, "message");
      const blanked = await call("PUT", base + "/live", {
        revision: second.revision,
        blank: true,
        itemId: prayer.id,
      });
      assert.equal(blanked.data.slideId, second.data.slideId);
      assert.deepEqual(blanked.data.style, second.data.style);
      assert.equal(blanked.data.blackoutTransition.contentTransition, "cut");
      assert.equal(
        blanked.data.blackoutTransition.backgroundTransition,
        "fade-through",
      );
      assert.equal(
        blanked.data.blackoutTransition.backgroundTransitionMs,
        1800,
      );
      const blackout = JSON.parse(String((await stageMessage)[0]));
      assert.equal(blackout.output.lines[0].text, "Always");
      assert.equal(blackout.output.itemStartedAt, started);
      await call("PUT", `/api/arrangements/${arr.id}`, {
        name: arr.name,
        musicalKey: arr.musicalKey,
        bpm: arr.bpm,
        timeSignature: arr.timeSignature,
        chart: "[D]Changed library words",
      });
      const reconnected = await attach("confidence");
      assert.equal(reconnected.event.output.lines[0].text, "Always");
      assert.equal(reconnected.event.output.lines[0].chords[0].chord, "Am");
      assert.equal(reconnected.event.output.itemStartedAt, started);
      const publicOutput = await call("GET", `/api/slides/output/${serviceId}`);
      assert.equal("confidence" in publicOutput.output, false);
      assert.equal(publicOutput.output.text, "Always");
      assert.deepEqual(
        publicOutput.output.blackoutTransition,
        blanked.data.blackoutTransition,
      );
      const restored = await call("PUT", base + "/live", {
        revision: blanked.revision,
        blank: false,
        itemId: prayer.id,
      });
      assert.equal(restored.data.blank, false);
      assert.equal(restored.data.slideId, second.data.slideId);
      assert.deepEqual(
        restored.data.blackoutTransition,
        blanked.data.blackoutTransition,
      );
      const closed = once(reconnected.socket, "close");
      reconnected.socket.send(
        JSON.stringify({ type: "select-service", serviceId }),
      );
      assert.equal((await closed)[0], 4400);
    } finally {
      for (const socket of sockets) socket.terminate();
      await app.close();
      await c.db.delete(slideRecords).where(eq(slideRecords.updatedBy, name));
      if (serviceId)
        await c.db.delete(services).where(eq(services.id, serviceId));
      if (songId) await c.db.delete(songs).where(eq(songs.id, songId));
      await c.db.delete(slideOperators).where(eq(slideOperators.name, name));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
