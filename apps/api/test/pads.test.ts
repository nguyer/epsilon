import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, scryptSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, pads, slideOperators } from "@church/database";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.js";

test(
  "pad parts reuse keyed audio uploads, ranges and trash while respecting Songs and Charts permissions",
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async () => {
    const connection = connect(process.env.TEST_DATABASE_URL!);
    const path = await mkdtemp(join(tmpdir(), "epsilon-pads-"));
    const app = await buildApp(connection.db, path);
    const users: string[] = [];
    let padId: string | undefined;
    async function operator(appAccess: string[]) {
      const username = "pad-test-" + randomUUID().slice(0, 8);
      const password = "pad-test-password";
      const salt = randomUUID();
      const [user] = await connection.db
        .insert(slideOperators)
        .values({
          name: username,
          userType: "User",
          appAccess,
          passwordHash:
            salt + ":" + scryptSync(password, salt, 64).toString("hex"),
        })
        .returning();
      users.push(user.id);
      const result = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { name: username, password },
      });
      assert.equal(result.statusCode, 200, result.body);
      return { authorization: "Bearer " + result.json().token };
    }
    try {
      const [songsOnly, chartsOnly, noAccess] = await Promise.all([
        operator(["songs"]),
        operator(["charts"]),
        operator([]),
      ]);
      assert.equal(
        (await app.inject({ url: "/api/pads", headers: noAccess })).statusCode,
        403,
      );
      const create = (headers: Record<string, string>) =>
        app.inject({
          method: "POST",
          url: "/api/pads",
          headers,
          payload: { name: "Ambient" },
        });
      assert.equal((await create(chartsOnly)).statusCode, 403);
      const created = await create(songsOnly);
      assert.equal(created.statusCode, 201, created.body);
      padId = created.json().id;
      const upload = (key: string) =>
        app.inject({
          method: "POST",
          url:
            "/api/pads/" + padId + "/resources?key=" + encodeURIComponent(key),
          headers: {
            ...songsOnly,
            "content-type": "multipart/form-data; boundary=pad-test",
          },
          payload: Buffer.from(
            '--pad-test\r\nContent-Disposition: form-data; name="file"; filename="Keys.wav"\r\nContent-Type: audio/wav\r\n\r\npad-audio\r\n--pad-test--\r\n',
          ),
        });
      assert.equal((await upload("H")).statusCode, 400);
      const part = await upload("F#");
      assert.equal(part.statusCode, 201, part.body);
      assert.equal(part.json().musicalKey, "F#");
      const catalog = await app.inject({
        url: "/api/pads",
        headers: chartsOnly,
      });
      const pad = catalog
        .json()
        .find((entry: { id: string }) => entry.id === padId);
      assert.equal(pad.resources[0].part, undefined);
      const resourceUrl = "/api/resources/" + part.json().id;
      const category = await app.inject({
        method: "PATCH",
        url: resourceUrl,
        headers: songsOnly,
        payload: { part: "keys" },
      });
      assert.equal(category.statusCode, 400);
      const renamed = await app.inject({
        method: "PATCH",
        url: resourceUrl,
        headers: songsOnly,
        payload: { name: "F# Base.wav" },
      });
      assert.equal(renamed.statusCode, 200);
      assert.equal(renamed.json().part, null);
      assert.equal(
        (await app.inject({ url: resourceUrl, headers: noAccess })).statusCode,
        403,
      );
      const range = await app.inject({
        url: resourceUrl,
        headers: { ...chartsOnly, range: "bytes=0-2" },
      });
      assert.equal(range.statusCode, 206, range.body);
      assert.equal(range.body, "pad");
      assert.equal(
        (
          await app.inject({
            method: "DELETE",
            url: resourceUrl,
            headers: chartsOnly,
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await app.inject({
            method: "DELETE",
            url: resourceUrl,
            headers: songsOnly,
          })
        ).statusCode,
        200,
      );
      const trashed = (
        await app.inject({ url: "/api/pads", headers: songsOnly })
      )
        .json()
        .find((entry: { id: string }) => entry.id === padId);
      assert.equal(trashed.trashedResources[0].id, part.json().id);
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: resourceUrl + "/restore",
            headers: songsOnly,
          })
        ).statusCode,
        200,
      );
    } finally {
      await app.close();
      if (padId) await connection.db.delete(pads).where(eq(pads.id, padId));
      for (const user of users)
        await connection.db
          .delete(slideOperators)
          .where(eq(slideOperators.id, user));
      await connection.close();
      await rm(path, { recursive: true, force: true });
    }
  },
);
