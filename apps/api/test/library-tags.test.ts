import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { connect, songs } from "@church/database";
import type { LibraryTagTarget, Song } from "@church/music-model";
import { eq } from "drizzle-orm";
import { buildApp } from "./auth-fixture.js";

test(
  "library tags are reused across scopes, reach Plans and disappear after their last use",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const db = connect(process.env.TEST_DATABASE_URL!);
    const dir = await mkdtemp(join(tmpdir(), "library-tags-"));
    const app = await buildApp(db.db, dir);
    const name = "John's preferred " + randomUUID().slice(0, 8);
    const created: string[] = [];
    try {
      async function createSong() {
        const response = await app.inject({
          method: "POST",
          url: "/api/songs",
          payload: { title: name },
        });
        assert.equal(response.statusCode, 201, response.body);
        const song = response.json<Song>();
        created.push(song.id);
        return song;
      }
      const song = await createSong();
      const other = await createSong();
      const arrangementId = song.arrangements[0].id;
      const arrangement = { arrangementId };
      const key = { arrangementId, musicalKey: "Bb" } as const;
      const catalog = async () =>
        (await app.inject("/api/songs/tags")).json<string[]>();
      const mutate = (
        method: "POST" | "DELETE",
        target: LibraryTagTarget,
        label = name,
      ) =>
        app.inject({
          method,
          url: "/api/songs/" + song.id + "/tags",
          payload: { target, name: label },
        });

      assert.equal((await mutate("POST", { musicalKey: "G" })).statusCode, 400);
      assert.equal(
        (await mutate("POST", { arrangementId: other.arrangements[0].id }))
          .statusCode,
        404,
      );
      assert.deepEqual((await mutate("POST", {}, " " + name + " ")).json(), [
        name,
      ]);
      assert.deepEqual(
        (await mutate("POST", arrangement, name.toUpperCase())).json(),
        [name],
      );
      assert.deepEqual((await mutate("POST", key)).json(), [name]);
      assert.deepEqual((await mutate("POST", key, name.toLowerCase())).json(), [
        name,
      ]);
      assert.equal((await catalog()).filter((tag) => tag === name).length, 1);

      const list = (await app.inject("/api/songs")).json<Song[]>();
      assert.deepEqual(list.find(({ id }) => id === song.id)?.tags, [name]);
      const detail = (await app.inject("/api/songs/" + song.id)).json<Song>();
      assert.deepEqual(detail.tags, [name]);
      assert.deepEqual(detail.arrangements[0].tags, [name]);
      assert.deepEqual(detail.arrangements[0].keyTags, { Bb: [name] });

      await mutate("DELETE", {});
      await mutate("DELETE", arrangement);
      assert.ok((await catalog()).includes(name));
      assert.deepEqual((await mutate("DELETE", key)).json(), []);
      assert.ok(!(await catalog()).includes(name));
    } finally {
      await app.close();
      for (const id of created)
        await db.db.delete(songs).where(eq(songs.id, id));
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
