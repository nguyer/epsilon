import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  connect,
  services,
  songs,
  slideRecords,
  slideOperators,
} from "@church/database";
import { buildApp } from "./auth-fixture.js";
test(
  "Slides service mutations persist in Planning with authentication, revision checks, archive checks and preserved library/live data",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const c = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "slides-plan-")),
      app = await buildApp(c.db, dir),
      name = "slides-plan-" + randomUUID().slice(0, 8);
    let serviceId = "",
      songId = "",
      token = "";
    async function call(
      method: any,
      url: string,
      payload?: unknown,
      auth = token,
    ) {
      return app.inject({
        method,
        url,
        payload: payload as any,
        headers: auth ? { authorization: `Bearer ${auth}` } : {},
      });
    }
    try {
      const registration = await call("POST", "/api/slides/auth/register", {
        name,
        password: "temporary-plan-test",
      });
      assert.equal(registration.statusCode, 201);
      token = registration.json().token;
      const song = (
        await call("POST", "/api/songs", { title: "Slide planning fixture" })
      ).json();
      songId = song.id;
      const arr = (
        await call("POST", `/api/songs/${songId}/arrangements`, {
          name: "Original",
          musicalKey: "C",
          chart: "[C]Original lyric",
        })
      ).json();
      const service = (
        await call("POST", "/api/services", {
          title: "Slides planning fixture",
          serviceDate: "2026-11-22",
        })
      ).json();
      serviceId = service.id;
      const base = `/api/slides/services/${serviceId}`;
      const welcome = {
        kind: "prayer",
        title: "Welcome and prayer",
        notes: "Opening",
        durationMinutes: 3,
      };
      assert.equal(
        (
          await call(
            "POST",
            base + "/plan-items",
            { revision: service.revision, item: welcome },
            "",
          )
        ).statusCode,
        401,
      );
      let res = await call("POST", base + "/plan-items", {
        revision: service.revision,
        item: welcome,
      });
      assert.equal(res.statusCode, 201, res.body);
      let room = res.json();
      const welcomeId = room.items[0].id;
      let plan = (await call("GET", `/api/services/${serviceId}`)).json();
      assert.equal(plan.items[0].notes, "Opening");
      assert.equal(plan.items[0].durationMinutes, 3);
      const oldRevision = room.service.revision;
      res = await call("POST", base + "/plan-items", {
        revision: oldRevision,
        item: { kind: "song", arrangementId: arr.id },
      });
      assert.equal(res.statusCode, 201, res.body);
      room = res.json();
      const songItem = room.items.find((i: any) => i.kind === "song");
      assert.equal(songItem.slides[0].text, "Original lyric");
      assert.equal(
        (
          await call("POST", base + "/plan-items", {
            revision: oldRevision,
            item: welcome,
          })
        ).statusCode,
        409,
      );
      res = await call("PUT", base + "/plan-order", {
        revision: room.service.revision,
        itemIds: [songItem.id, welcomeId],
      });
      assert.equal(res.statusCode, 200, res.body);
      room = res.json();
      plan = (await call("GET", `/api/services/${serviceId}`)).json();
      assert.deepEqual(
        plan.items.map((i: any) => i.id),
        [songItem.id, welcomeId],
      );
      assert.deepEqual(
        plan.items.map((i: any) => i.position),
        [0, 1],
      );
      assert.equal(
        (
          await call("PUT", base + "/plan-order", {
            revision: room.service.revision,
            itemIds: [welcomeId],
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await call("DELETE", base + "/plan-items/" + randomUUID(), {
            revision: room.service.revision,
          })
        ).statusCode,
        404,
      );
      const live = await call("PUT", base + "/live", {
        revision: 0,
        itemId: songItem.id,
        slideId: songItem.slides[0].id,
        itemRevision: songItem.record.revision,
        sourceHash: songItem.sourceHash,
      });
      assert.equal(live.statusCode, 200, live.body);
      res = await call("DELETE", base + "/plan-items/" + songItem.id, {
        revision: room.service.revision,
      });
      assert.equal(res.statusCode, 200, res.body);
      room = res.json();
      plan = (await call("GET", `/api/services/${serviceId}`)).json();
      assert.deepEqual(
        plan.items.map((i: any) => i.id),
        [welcomeId],
      );
      assert.equal(plan.items[0].position, 0);
      assert.equal(room.live.data.text, "Original lyric");
      assert.equal(room.live.data.blank, false);
      assert.equal(
        (await call("GET", `/api/songs/${songId}`))
          .json()
          .arrangements.find((a: any) => a.id === arr.id).chart,
        "[C]Original lyric",
      );
      assert.equal(
        (
          await call("DELETE", base + "/plan-items/" + welcomeId, {
            revision: oldRevision,
          })
        ).statusCode,
        409,
      );
      const slides = [{ id: randomUUID(), text: "Welcome slides" }];
      const welcomeStyle = { ...room.items[0].style, background: "#123456" };
      res = await call("PUT", base + `/items/${welcomeId}`, {
        revision: 0,
        sourceHash: "",
        data: { slides, style: welcomeStyle },
      });
      assert.equal(res.statusCode, 200, res.body);
      const path = base + `/plan-items/${welcomeId}/duplicate`;
      const revision = room.service.revision;
      res = await call("POST", path, { revision });
      assert.equal(res.statusCode, 201, res.body);
      room = res.json();
      const copy = room.items[1];
      assert.notEqual(copy.id, welcomeId);
      assert.deepEqual(copy.slides, room.items[0].slides);
      assert.equal(copy.style.background, "#123456");
      assert.equal(copy.record.revision, 1);
      assert.equal(room.live.data.text, "Original lyric");
      assert.equal((await call("POST", path, { revision })).statusCode, 409);
      assert.equal(
        (await call("POST", path, { revision: room.service.revision }, ""))
          .statusCode,
        401,
      );

      res = await call(
        "POST",
        `/api/services/${serviceId}/items/${welcomeId}/duplicate`,
        {
          revision: room.service.revision,
        },
      );
      assert.equal(res.statusCode, 201, res.body);
      plan = res.json();
      assert.equal(plan.items.length, 3);
      assert.deepEqual(
        plan.items.map((item: any) => item.position),
        [0, 1, 2],
      );
      assert.equal(plan.items[0].id, welcomeId);
      assert.equal(plan.items[2].id, copy.id);
      assert.equal(plan.items[1].notes, "Opening");
      assert.equal(plan.items[1].durationMinutes, 3);
      const planCopy = plan.items[1].id;
      room = (await call("GET", base)).json();
      assert.deepEqual(room.items[1].slides, copy.slides);
      res = await call("DELETE", base + `/plan-items/${planCopy}`, {
        revision: room.service.revision,
      });
      assert.equal(res.statusCode, 200, res.body);
      room = res.json();
      assert.deepEqual(
        room.items.map((item: any) => item.id),
        [welcomeId, copy.id],
      );
      res = await call("POST", `/api/services/${serviceId}/archive`, {
        revision: room.service.revision,
        archived: true,
      });
      assert.equal(res.statusCode, 200);
      plan = res.json();
      assert.equal(
        (
          await call("POST", base + "/plan-items", {
            revision: plan.revision,
            item: welcome,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (await call("POST", path, { revision: plan.revision })).statusCode,
        409,
      );
      await call("POST", "/api/slides/auth/logout");
      assert.equal(
        (
          await call("PUT", base + "/plan-order", {
            revision: plan.revision,
            itemIds: [welcomeId],
          })
        ).statusCode,
        401,
      );
    } finally {
      await app.close();
      if (serviceId) {
        await c.db
          .delete(slideRecords)
          .where(eq(slideRecords.key, `live:${serviceId}`));
        await c.db.delete(services).where(eq(services.id, serviceId));
      }
      if (songId) await c.db.delete(songs).where(eq(songs.id, songId));
      await c.db.delete(slideOperators).where(eq(slideOperators.name, name));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
