import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  connect,
  slideOperators,
  slideSessions,
  songs,
} from "@church/database";
import { eq, inArray } from "drizzle-orm";
import { buildApp } from "../src/app.js";
test(
  "multitrack parts, shared levels and per-user audio preferences persist with app permissions and isolated field updates",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const c = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "church-audio-test-")),
      app = await buildApp(c.db, dir);
    const users: string[] = [],
      createdSongs: string[] = [];
    async function account(apps: string[]) {
      const token = randomBytes(24).toString("hex"),
        [user] = await c.db
          .insert(slideOperators)
          .values({
            name: `audio-${token.slice(0, 16)}`,
            passwordHash: "fixture",
            userType: "User",
            appAccess: apps,
          })
          .returning();
      users.push(user.id);
      await c.db.insert(slideSessions).values({
        operatorId: user.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 600000),
      });
      return { authorization: `Bearer ${token}` };
    }
    try {
      const music = await account(["songs"]),
        a = await account(["charts", "slides"]),
        b = await account(["charts"]),
        slidesOnly = await account(["slides"]);
      const create = await app.inject({
        method: "POST",
        url: "/api/songs",
        headers: music,
        payload: { title: "Audio mapping test" },
      });
      assert.equal(create.statusCode, 201);
      const song = create.json();
      createdSongs.push(song.id);
      const arr = song.arrangements[0];
      const upload = await app.inject({
        method: "POST",
        url: `/api/arrangements/${arr.id}/resources?kind=stem`,
        headers: {
          ...music,
          "content-type": "multipart/form-data; boundary=audio-test",
        },
        payload: Buffer.from(
          '--audio-test\r\nContent-Disposition: form-data; name="file"; filename="01_Click.wav"\r\nContent-Type: audio/wav\r\n\r\nRIFFtestWAVE\r\n--audio-test--\r\n',
        ),
      });
      assert.equal(upload.statusCode, 201);
      const resourceId = upload.json().id;
      const detail = (
        await app.inject({ url: `/api/songs/${song.id}`, headers: a })
      ).json();
      assert.equal(detail.arrangements[0].resources[0].part, "click");
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/resources/${resourceId}`,
            headers: a,
            payload: { part: "guide" },
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/resources/${resourceId}`,
            headers: music,
            payload: { part: "guide" },
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (
          await app.inject({
            method: "PUT",
            url: `/api/arrangements/${arr.id}`,
            headers: a,
            payload: { ...arr, playbackGainDb: -6 },
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await app.inject({
            method: "PUT",
            url: `/api/arrangements/${arr.id}`,
            headers: music,
            payload: { ...arr, playbackGainDb: -6 },
          })
        ).statusCode,
        200,
      );
      const arrangementUrl = `/api/arrangements/${arr.id}`;
      const setGain = (stemGainDbByKey: Record<string, number>) =>
        app.inject({
          method: "PUT",
          url: arrangementUrl,
          headers: music,
          payload: { ...arr, playbackGainDb: -6, stemGainDbByKey },
        });
      assert.equal((await setGain({ G: -4 })).statusCode, 200);
      assert.equal((await setGain({ D: 2 })).statusCode, 200);
      assert.equal((await setGain({ D: 13 })).statusCode, 400);
      assert.equal((await setGain({ invalid: 1 })).statusCode, 400);
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url: arrangementUrl,
            headers: a,
            payload: { name: "Forbidden" },
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url: arrangementUrl,
            headers: music,
            payload: { name: "Renamed arrangement" },
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (await app.inject({ url: "/api/audio-preferences" })).statusCode,
        401,
      );
      assert.equal(
        (await app.inject({ url: "/api/audio-preferences", headers: music }))
          .statusCode,
        403,
      );
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url: "/api/audio-preferences",
            headers: a,
            payload: { part: "guide", route: { kind: "mono", channel: 3 } },
          })
        ).statusCode,
        200,
      );
      assert.deepEqual(
        (
          await app.inject({ url: "/api/audio-preferences", headers: b })
        ).json(),
        { routes: {} },
      );
      const url = `/api/audio-preferences/arrangements/${arr.id}`;
      const initial = (await app.inject({ url, headers: a })).json();
      assert.equal(initial.master, 1);
      assert.equal(initial.masterMuted, false);
      const changes = await Promise.all(
        [
          { master: 0.65 },
          { masterMuted: true },
          { resourceId, volume: 0.4 },
          { resourceId, muted: true },
          { resourceId, route: { kind: "mono", channel: 5 } },
        ].map((payload) =>
          app.inject({ method: "PATCH", url, headers: a, payload }),
        ),
      );
      assert.ok(changes.every((result) => result.statusCode === 200));
      const saved = (await app.inject({ url, headers: a })).json();
      assert.equal(saved.master, 0.65);
      assert.equal(saved.masterMuted, true);
      assert.deepEqual(saved.tracks[resourceId], {
        volume: 0.4,
        muted: true,
        route: { kind: "mono", channel: 5 },
      });
      assert.deepEqual(
        (await app.inject({ url, headers: b })).json().tracks,
        {},
      );
      const unmute = await app.inject({
        method: "PATCH",
        url,
        headers: a,
        payload: { masterMuted: false },
      });
      assert.equal(unmute.json().master, 0.65);
      assert.equal(unmute.json().masterMuted, false);
      const boosted = await app.inject({
        method: "PATCH",
        url,
        headers: a,
        payload: { resourceId, volume: Math.pow(10, 3 / 20) },
      });
      assert.equal(boosted.statusCode, 200);
      assert.equal(
        boosted.json().tracks[resourceId].volume,
        Math.pow(10, 3 / 20),
      );
      await app.inject({
        method: "PATCH",
        url,
        headers: a,
        payload: { resourceId, volume: 0.4 },
      });
      const reset = await app.inject({
        method: "PATCH",
        url,
        headers: a,
        payload: { resourceId, route: null },
      });
      assert.deepEqual(reset.json().tracks[resourceId], {
        volume: 0.4,
        muted: true,
      });
      assert.equal(
        (
          await app.inject({
            method: "PATCH",
            url,
            headers: a,
            payload: {
              resourceId: "00000000-0000-4000-8000-000000000000",
              volume: 0.5,
            },
          })
        ).statusCode,
        400,
      );
      const slidesMix = url + "?app=slides";
      const slidesDefaults = "/api/audio-preferences?app=slides";
      assert.equal(
        (await app.inject({ url: slidesMix, headers: b })).statusCode,
        403,
      );
      assert.equal(
        (await app.inject({ url, headers: slidesOnly })).statusCode,
        403,
      );
      assert.equal(
        (await app.inject({ url: slidesMix, headers: slidesOnly })).statusCode,
        200,
      );
      assert.equal(
        (await app.inject({ url: url + "?app=other", headers: a })).statusCode,
        400,
      );
      assert.deepEqual(
        (await app.inject({ url: slidesMix, headers: a })).json(),
        {
          master: 1,
          masterMuted: false,
          tracks: {},
        },
      );
      const slidesRoute = { kind: "mono", channel: 1 };
      const independentChanges = await Promise.all([
        app.inject({
          method: "PATCH",
          url: slidesDefaults,
          headers: a,
          payload: { part: "guide", route: slidesRoute },
        }),
        app.inject({
          method: "PATCH",
          url: slidesMix,
          headers: a,
          payload: {
            resourceId,
            volume: 0.9,
            muted: false,
            solo: true,
            route: slidesRoute,
          },
        }),
        app.inject({
          method: "PATCH",
          url: slidesMix,
          headers: a,
          payload: { master: 0.8 },
        }),
        app.inject({
          method: "PATCH",
          url: slidesMix,
          headers: a,
          payload: { masterMuted: true },
        }),
        app.inject({
          method: "PATCH",
          url,
          headers: a,
          payload: { resourceId, solo: false },
        }),
      ]);
      assert.ok(
        independentChanges.every(({ statusCode }) => statusCode === 200),
      );
      assert.deepEqual(
        (await app.inject({ url: slidesMix, headers: a })).json(),
        {
          master: 0.8,
          masterMuted: true,
          tracks: {
            [resourceId]: {
              volume: 0.9,
              muted: false,
              solo: true,
              route: slidesRoute,
            },
          },
        },
      );
      assert.deepEqual((await app.inject({ url, headers: a })).json(), {
        master: 0.65,
        masterMuted: false,
        tracks: { [resourceId]: { volume: 0.4, muted: true, solo: false } },
      });
      assert.deepEqual(
        (await app.inject({ url: slidesDefaults, headers: a })).json(),
        { routes: { guide: slidesRoute } },
      );
      assert.deepEqual(
        (
          await app.inject({ url: "/api/audio-preferences", headers: a })
        ).json(),
        { routes: { guide: { kind: "mono", channel: 3 } } },
      );
      const after = (
        await app.inject({ url: `/api/songs/${song.id}`, headers: b })
      ).json().arrangements[0];
      assert.equal(after.playbackGainDb, -6);
      assert.equal(after.name, "Renamed arrangement");
      assert.deepEqual(after.stemGainDbByKey, { D: 2, G: -4 });
      assert.equal(after.resources[0].part, "guide");
    } finally {
      await app.close();
      if (createdSongs.length)
        await c.db.delete(songs).where(inArray(songs.id, createdSongs));
      if (users.length)
        await c.db
          .delete(slideOperators)
          .where(inArray(slideOperators.id, users));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
