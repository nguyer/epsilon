import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { connect, songs } from "@church/database";
import type {
  LibraryTag,
  LibraryTagChanges,
  LibraryTagTarget,
  Song,
} from "@church/music-model";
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
      const initial = { name, color: null };
      const arrangementId = song.arrangements[0].id;
      const arrangement = { arrangementId };
      const key = { arrangementId, musicalKey: "Bb" } as const;
      const catalog = async () =>
        (await app.inject("/api/songs/tags")).json<LibraryTag[]>();
      const mutate = (
        method: "POST" | "DELETE",
        target: LibraryTagTarget,
        label = name,
        songId = song.id,
      ) =>
        app.inject({
          method,
          url: "/api/songs/" + songId + "/tags",
          payload: { target, name: label },
        });

      assert.equal((await mutate("POST", { musicalKey: "G" })).statusCode, 400);
      assert.equal(
        (await mutate("POST", { arrangementId: other.arrangements[0].id }))
          .statusCode,
        404,
      );
      assert.deepEqual((await mutate("POST", {}, " " + name + " ")).json(), [
        initial,
      ]);
      assert.deepEqual(
        (await mutate("POST", arrangement, name.toUpperCase())).json(),
        [initial],
      );
      assert.deepEqual((await mutate("POST", key)).json(), [initial]);
      assert.deepEqual((await mutate("POST", key, name.toLowerCase())).json(), [
        initial,
      ]);
      assert.equal(
        (await catalog()).filter((tag) => tag.name === name).length,
        1,
      );

      const list = (await app.inject("/api/songs")).json<Song[]>();
      assert.deepEqual(list.find(({ id }) => id === song.id)?.tags, [initial]);
      const detail = (await app.inject("/api/songs/" + song.id)).json<Song>();
      assert.deepEqual(detail.tags, [initial]);
      assert.deepEqual(detail.arrangements[0].tags, [initial]);
      assert.deepEqual(detail.arrangements[0].keyTags, { Bb: [initial] });

      const patch = (changes: LibraryTagChanges, label = name) =>
        app.inject({
          method: "PATCH",
          url: "/api/songs/tags",
          payload: { name: label, changes },
        });
      const taken = name + " 2";
      await mutate("POST", {}, taken, other.id);
      assert.equal((await patch({ name: taken })).statusCode, 409);
      assert.equal((await patch({ color: "red" })).statusCode, 400);
      const renamed = name + " new";
      assert.deepEqual((await patch({ name: renamed })).json(), {
        name: renamed,
        color: null,
      });
      const colored = { name: renamed, color: "#4a286d" };
      assert.deepEqual(
        (await patch({ color: "#4A286D" }, renamed)).json(),
        colored,
      );
      const changed = (await app.inject("/api/songs/" + song.id)).json<Song>();
      assert.deepEqual(changed.tags, [colored]);
      assert.deepEqual(changed.arrangements[0].tags, [colored]);
      assert.deepEqual(changed.arrangements[0].keyTags, { Bb: [colored] });
      assert.ok(
        (await catalog()).some(
          (tag) => tag.name === renamed && tag.color === colored.color,
        ),
      );
      assert.ok(!(await catalog()).some((tag) => tag.name === name));
      const newLink = (
        await mutate("POST", {}, renamed.toLowerCase(), other.id)
      ).json<LibraryTag[]>();
      assert.deepEqual(
        newLink.find((tag) => tag.name === renamed),
        colored,
      );
      assert.equal((await patch({ color: null }, renamed)).json().color, null);
      await mutate("DELETE", {}, renamed, other.id);
      await mutate("DELETE", {}, renamed);
      await mutate("DELETE", arrangement, renamed);
      assert.ok((await catalog()).some((tag) => tag.name === renamed));
      assert.deepEqual((await mutate("DELETE", key, renamed)).json(), []);
      assert.ok(!(await catalog()).some((tag) => tag.name === renamed));
    } finally {
      await app.close();
      for (const id of created)
        await db.db.delete(songs).where(eq(songs.id, id));
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
