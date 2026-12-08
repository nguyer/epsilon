import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connect,
  slideOperators,
  slideSessions,
  songs,
  arrangements,
  resources,
  services,
  serviceItems,
  peopleGroups,
  groupRoles,
  serviceGroups,
  serviceAssignments,
} from "@church/database";
import { eq, inArray } from "drizzle-orm";
import { buildApp } from "../src/app.js";
test(
  "transpose and private chart annotations persist with Charts permission",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const c = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "capo-test-"));
    let app = await buildApp(c.db, dir);
    const users: string[] = [],
      serviceIds: string[] = [];
    let songId: string | undefined;
    let groupId: string | undefined;
    async function account(access: string[]) {
      const token = randomBytes(24).toString("hex");
      const [u] = await c.db
        .insert(slideOperators)
        .values({
          name: "capo-" + token.slice(0, 12),
          passwordHash: "fixture",
          appAccess: access,
        })
        .returning();
      users.push(u.id);
      await c.db.insert(slideSessions).values({
        operatorId: u.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 600000),
      });
      return { authorization: `Bearer ${token}` };
    }
    try {
      const a = await account(["charts", "slides"]),
        b = await account(["charts"]),
        blocked = await account(["songs"]);
      const display = "/api/chart-preferences/display";
      assert.deepEqual(
        (await app.inject({ url: display, headers: a })).json(),
        {
          showAlbumArt: true,
          accentColor: null,
          chordsUseAccentColor: true,
        },
      );
      const saved = await app.inject({
        method: "PATCH",
        url: display,
        headers: a,
        payload: { showAlbumArt: false },
      });
      assert.equal(saved.statusCode, 200, saved.body);
      const accent = await app.inject({
        method: "PATCH",
        url: display,
        headers: a,
        payload: { accentColor: "#4A82CA", chordsUseAccentColor: false },
      });
      assert.equal(accent.statusCode, 200, accent.body);
      const invalidAccent = await app.inject({
        method: "PATCH",
        url: display,
        headers: a,
        payload: { accentColor: "url(example)" },
      });
      assert.equal(invalidAccent.statusCode, 400);
      const secondDevice = randomBytes(24).toString("hex");
      await c.db.insert(slideSessions).values({
        operatorId: users[0],
        tokenHash: createHash("sha256").update(secondDevice).digest("hex"),
        expiresAt: new Date(Date.now() + 600000),
      });
      const slidesDisplay = "/api/slides/preferences/display";
      assert.deepEqual(
        (await app.inject({ url: slidesDisplay, headers: a })).json(),
        { accentColor: null },
      );
      const slidesAccent = await app.inject({
        method: "PATCH",
        url: slidesDisplay,
        headers: a,
        payload: { accentColor: "#9c603e" },
      });
      assert.equal(slidesAccent.statusCode, 200, slidesAccent.body);
      const slidesOnSecondDevice = await app.inject({
        url: slidesDisplay,
        headers: { authorization: "Bearer " + secondDevice },
      });
      assert.deepEqual(slidesOnSecondDevice.json(), { accentColor: "#9c603e" });
      assert.equal(
        (await app.inject({ url: slidesDisplay, headers: b })).statusCode,
        403,
      );
      const loaded = await app.inject({
        url: display,
        headers: { authorization: "Bearer " + secondDevice },
      });
      assert.deepEqual(loaded.json(), {
        showAlbumArt: false,
        accentColor: "#4a82ca",
        chordsUseAccentColor: false,
      });
      assert.deepEqual(
        (await app.inject({ url: display, headers: b })).json(),
        {
          showAlbumArt: true,
          accentColor: null,
          chordsUseAccentColor: true,
        },
      );
      assert.equal(
        (await app.inject({ url: display, headers: blocked })).statusCode,
        403,
      );
      const [song] = await c.db
        .insert(songs)
        .values({ title: "Capo test" })
        .returning();
      songId = song.id;
      const [arr] = await c.db
        .insert(arrangements)
        .values({
          songId,
          name: "Default",
          musicalKey: "D",
          chart: "[D]Unchanged",
        })
        .returning();
      const [other] = await c.db
        .insert(arrangements)
        .values({ songId, name: "Alternate", musicalKey: "D" })
        .returning();
      const practice = {
        arrangementId: arr.id,
        kind: "practice",
        musicalKey: "D",
        name: "Practice",
        storageKey: randomUUID(),
        mime: "audio/wav",
        bytes: 42,
      };
      const [track, foreign] = await c.db
        .insert(resources)
        .values([
          practice,
          { ...practice, arrangementId: other.id, storageKey: randomUUID() },
        ])
        .returning();
      const choicesUrl = "/api/chart-preferences/arrangements";
      const choose = (headers: typeof a, payload: object) =>
        app.inject({
          method: "PATCH",
          url: choicesUrl + "/" + arr.id,
          headers,
          payload,
        });
      assert.equal(
        (await choose(blocked, { document: "chart" })).statusCode,
        403,
      );
      assert.equal((await choose(a, { track: foreign.id })).statusCode, 404);
      assert.equal((await choose(a, { document: track.id })).statusCode, 404);
      assert.equal((await choose(a, { document: "chart" })).statusCode, 200);
      assert.equal((await choose(a, { track: track.id })).statusCode, 200);
      assert.deepEqual(
        (await app.inject({ url: choicesUrl, headers: b })).json(),
        {},
      );
      const [group] = await c.db
        .insert(peopleGroups)
        .values({ name: "Capo " + randomUUID() })
        .returning();
      groupId = group.id;
      const [role] = await c.db
        .insert(groupRoles)
        .values({ groupId, name: "Musician" })
        .returning();
      const items: (typeof serviceItems.$inferSelect)[] = [];
      for (let n = 0; n < 2; n++) {
        const [service] = await c.db
          .insert(services)
          .values({ title: "Capo service", serviceDate: "2026-11-21" })
          .returning();
        serviceIds.push(service.id);
        const [serviceGroup] = await c.db
          .insert(serviceGroups)
          .values({ serviceId: service.id, groupId })
          .returning();
        await c.db.insert(serviceAssignments).values(
          users.slice(0, 2).map((userId) => ({
            serviceGroupId: serviceGroup.id,
            roleId: role.id,
            userId,
          })),
        );
        const [item] = await c.db
          .insert(serviceItems)
          .values({
            serviceId: service.id,
            position: 0,
            kind: "song",
            arrangementId: arr.id,
          })
          .returning();
        items.push(item);
      }
      const path = `/api/chart-preferences/services/${serviceIds[0]}`;
      assert.equal((await app.inject(path)).statusCode, 401);
      assert.equal(
        (await app.inject({ url: path, headers: blocked })).statusCode,
        403,
      );
      assert.deepEqual(
        (await app.inject({ url: path, headers: a })).json(),
        {},
      );
      const patch = (headers: typeof a, capo: number, item = items[0].id) =>
        app.inject({
          method: "PATCH",
          url: `${path}/items/${item}`,
          headers,
          payload: { capo },
        });
      assert.equal((await patch(a, 3)).statusCode, 200);
      assert.equal((await patch(a, 13)).statusCode, 400);
      assert.equal((await patch(a, -1)).statusCode, 400);
      assert.equal((await patch(a, 1.5)).statusCode, 400);
      assert.equal((await patch(a, 2, items[1].id)).statusCode, 404);
      assert.equal((await patch(blocked, 2)).statusCode, 403);
      assert.deepEqual(
        (await app.inject({ url: path, headers: b })).json(),
        {},
      );
      assert.deepEqual(
        (
          await app.inject({
            url: `/api/chart-preferences/services/${serviceIds[1]}`,
            headers: a,
          })
        ).json(),
        {},
      );
      await patch(b, 10);
      await app.close();
      app = await buildApp(c.db, dir);
      assert.deepEqual(
        (await app.inject({ url: choicesUrl, headers: a })).json(),
        {
          [arr.id]: { document: "chart", track: track.id },
        },
      );
      assert.deepEqual((await app.inject({ url: path, headers: a })).json(), {
        [items[0].id]: 3,
      });
      assert.deepEqual((await app.inject({ url: path, headers: b })).json(), {
        [items[0].id]: 10,
      });
      await patch(a, 0);
      assert.deepEqual((await app.inject({ url: path, headers: a })).json(), {
        [items[0].id]: 0,
      });
      const annotationsPath =
        "/api/chart-preferences/annotations/" + arr.id + "/chart:abcd:10";
      const first = {
        id: randomUUID(),
        mark: { kind: "text", text: "Hold", at: [0.2, 0.3], color: "#000000" },
        anchor: {
          kind: "chart",
          row: 0,
          column: 3,
          origin: [21, 30],
          width: 600,
          height: 400,
          font: 18,
        },
      };
      const second = { ...first, id: randomUUID() };
      const saveMarks = (
        headers: typeof a,
        put: (typeof first)[],
        remove: string[],
      ) =>
        app.inject({
          method: "PATCH",
          url: annotationsPath,
          headers,
          payload: { put, remove },
        });
      assert.equal((await saveMarks(blocked, [first], [])).statusCode, 403);
      assert.equal((await saveMarks(a, [first], [])).statusCode, 200);
      assert.equal((await saveMarks(a, [second], [])).statusCode, 200);
      const readMarks = async (headers: typeof a) =>
        (await app.inject({ url: annotationsPath, headers })).json();
      assert.deepEqual(await readMarks(b), []);
      assert.equal((await readMarks(a)).length, 2);
      assert.equal((await saveMarks(b, [], [first.id])).statusCode, 200);
      assert.equal((await readMarks(a)).length, 2);
      assert.equal((await saveMarks(a, [], [first.id])).statusCode, 200);
      assert.deepEqual(await readMarks(a), [second]);
      const [unchanged] = await c.db
        .select()
        .from(arrangements)
        .where(eq(arrangements.id, arr.id));
      assert.equal(unchanged.chart, "[D]Unchanged");
      assert.equal(unchanged.musicalKey, "D");
    } finally {
      await app.close();
      if (serviceIds.length)
        await c.db.delete(services).where(inArray(services.id, serviceIds));
      if (groupId)
        await c.db.delete(peopleGroups).where(eq(peopleGroups.id, groupId));
      if (songId) await c.db.delete(songs).where(eq(songs.id, songId));
      if (users.length)
        await c.db
          .delete(slideOperators)
          .where(inArray(slideOperators.id, users));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
