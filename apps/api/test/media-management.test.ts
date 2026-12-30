import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile, stat, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql, eq } from "drizzle-orm";
import { connect, resources, mediaFileDeletions } from "@church/database";
import { defaultStyle } from "@church/slides-model";
import { buildApp } from "./auth-fixture.js";

test(
  "Media moves preserve live slide references; Trash restores hierarchies, enforces permissions and safely purges bytes",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    // Empty Trash is church-wide: give this test its own database, not the suite's shared fixtures.
    const admin = connect(process.env.TEST_DATABASE_URL!),
      database = "media_trash_" + randomUUID().replaceAll("-", ""),
      url = new URL(process.env.TEST_DATABASE_URL!),
      directory = await mkdtemp(join(tmpdir(), "epsilon-trash-"));
    await admin.db.execute(sql.raw(`create database "${database}"`));
    url.pathname = "/" + database;
    const c = connect(url.href);
    let app: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      await migrate(c.db, {
        migrationsFolder: fileURLToPath(
          new URL("../../../packages/database/drizzle", import.meta.url),
        ),
      });
      app = await buildApp(c.db, directory);
      const token = (
        await app.inject({
          method: "POST",
          url: "/api/slides/auth/register",
          payload: { name: "media-admin", password: "test-password-long" },
        })
      ).json().token;
      async function call(
        method: any,
        path: string,
        payload?: any,
        as = token,
      ) {
        return app!.inject({
          method,
          url: path,
          payload,
          headers: { authorization: `Bearer ${as}` },
        });
      }
      async function ok(method: any, path: string, payload?: any, as = token) {
        const res = await call(method, path, payload, as);
        assert.ok(res.statusCode < 400, res.body);
        return res.json();
      }
      const folder = await ok("POST", "/api/media/folders", {
          name: "Backgrounds",
        }),
        child = await ok("POST", "/api/media/folders", {
          name: "Inside",
          parentId: folder.id,
        }),
        target = await ok("POST", "/api/media/folders", {
          name: "Destination",
        });
      assert.equal(
        (
          await call("PATCH", `/api/media/folders/${folder.id}`, {
            parentId: child.id,
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (await call("DELETE", `/api/media/folders/${folder.id}`)).statusCode,
        409,
      );
      const png = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVZkAAAAASUVORK5CYII=",
          "base64",
        ),
        boundary = "test-media-boundary";
      const uploadImage = (file: Buffer) =>
        app!.inject({
          method: "POST",
          url: `/api/media/assets?folderId=${child.id}`,
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": `multipart/form-data; boundary=${boundary}`,
          },
          payload: Buffer.concat([
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="Background.png"\r\nContent-Type: image/png\r\n\r\n`,
            ),
            file,
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]),
        });
      assert.deepEqual(await ok("GET", "/api/settings/media"), {
        mediaUploadLimitMb: 100,
        stemZipUploadLimitMb: 2047,
      });
      for (const mediaUploadLimitMb of [0, 1.5, 2147483648]) {
        assert.equal(
          (await call("PUT", "/api/settings/media", { mediaUploadLimitMb }))
            .statusCode,
          400,
        );
      }
      assert.equal(
        (await ok("PUT", "/api/settings/media", { mediaUploadLimitMb: 8192 }))
          .mediaUploadLimitMb,
        8192,
      );
      await ok("PUT", "/api/settings/media", { mediaUploadLimitMb: 100 });
      for (const stemZipUploadLimitMb of [0, 1.5, 4097]) {
        assert.equal(
          (await call("PUT", "/api/settings/media", { stemZipUploadLimitMb }))
            .statusCode,
          400,
        );
      }
      assert.deepEqual(
        await ok("PUT", "/api/settings/media", { stemZipUploadLimitMb: 4096 }),
        { mediaUploadLimitMb: 100, stemZipUploadLimitMb: 4096 },
      );
      await ok("PUT", "/api/settings/media", { mediaUploadLimitMb: 1 });
      const max = 1024 * 1024;
      const imageAtLimit = Buffer.alloc(max);
      png.copy(imageAtLimit);
      const tooLarge = await uploadImage(
        Buffer.concat([imageAtLimit, Buffer.alloc(1)]),
      );
      assert.equal(tooLarge.statusCode, 413, tooLarge.body);
      assert.deepEqual(await readdir(join(directory, "projection")), []);
      const upload = await uploadImage(imageAtLimit);
      assert.equal(upload.statusCode, 201, upload.body);
      const fileId = upload.json().id;
      const batch = [
        { id: fileId, kind: "media" },
        { id: child.id, kind: "folder" },
      ];
      assert.equal(
        (
          await call("POST", "/api/media/items/move", {
            items: batch,
            folderId: child.id,
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (await ok("GET", `/api/media?folderId=${child.id}`)).assets[0].id,
        fileId,
      );
      assert.equal(
        (
          await call("POST", "/api/media/items/move", {
            items: [...batch, { id: randomUUID(), kind: "media" }],
            folderId: target.id,
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (await ok("GET", `/api/media?folderId=${child.id}`)).assets[0].id,
        fileId,
        "failed batch leaves earlier rows unchanged",
      );
      await ok("POST", "/api/media/items/move", {
        items: batch,
        folderId: target.id,
      });
      assert.equal(
        (await ok("GET", `/api/media?folderId=${target.id}`)).assets[0].id,
        fileId,
      );
      assert.equal(
        (await ok("GET", `/api/media?folderId=${target.id}`)).folders[0].id,
        child.id,
      );
      await ok("POST", "/api/media/items/move", {
        items: [{ id: child.id, kind: "folder" }],
        folderId: folder.id,
      });
      await ok("POST", "/api/media/items/move", {
        items: [{ id: fileId, kind: "media" }],
        folderId: child.id,
      });

      const asset = upload.json(),
        content = `/api/media/assets/${asset.id}/content`;
      let plan = await ok("POST", "/api/services", {
        title: "Presentation",
        serviceDate: "2026-11-23",
      });
      plan = await ok("POST", `/api/services/${plan.id}/items`, {
        revision: plan.revision,
        item: { kind: "other", title: "Welcome" },
      });
      const itemId = plan.items[0].id,
        slideId = randomUUID(),
        base = `/api/slides/services/${plan.id}`;
      await ok("PUT", `${base}/items/${itemId}`, {
        revision: 0,
        sourceHash: "",
        data: {
          style: {
            ...defaultStyle,
            backgroundMedia: { id: asset.id, kind: "image" },
          },
          slides: [{ id: slideId, text: "Welcome" }],
        },
      });
      const room = await ok("GET", base);
      await ok("PUT", `${base}/live`, {
        revision: 0,
        itemId,
        slideId,
        itemRevision: 1,
        sourceHash: room.items[0].sourceHash,
      });
      await ok("PATCH", `/api/media/assets/${asset.id}`, {
        name: "Renamed.png",
        folderId: target.id,
      });
      await ok("PATCH", `/api/media/folders/${target.id}`, {
        name: "Moved",
        parentId: folder.id,
      });
      assert.equal(
        (await ok("GET", `/api/media?folderId=${child.id}`)).assets.length,
        0,
      );
      assert.equal(
        (await ok("GET", `/api/media?folderId=${target.id}`)).assets[0].name,
        "Renamed.png",
      );
      assert.equal(
        (await ok("GET", `/api/slides/output/${plan.id}`)).output.style
          .backgroundMedia.id,
        asset.id,
      );
      assert.ok((await app.inject(content)).rawPayload.equals(imageAtLimit));
      await ok("DELETE", `/api/media/assets/${asset.id}`);
      assert.equal(
        (await ok("GET", `/api/media?folderId=${target.id}`)).assets.length,
        0,
      );
      assert.equal(
        (await app.inject(content)).statusCode,
        200,
        "Trashing doesn't interrupt existing slide references",
      );
      await ok("POST", `/api/media/trash/media/${asset.id}/restore`);
      await ok("DELETE", `/api/media/folders/${child.id}`);
      await ok("POST", `/api/media/trash/folder/${child.id}/restore`);

      const song = await ok("POST", "/api/songs", { title: "Trash song" }),
        arr = song.arrangements[0];
      const key1 = randomUUID(),
        key2 = randomUUID();
      await writeFile(join(directory, key1), "stem one");
      await writeFile(join(directory, key2), "stem two");
      const [r1, r2] = await c.db
        .insert(resources)
        .values(
          [key1, key2].map((storageKey, i) => ({
            arrangementId: arr.id,
            kind: "stem",
            musicalKey: arr.musicalKey,
            name: `Stem ${i}`,
            storageKey,
            mime: "audio/wav",
            bytes: 8,
          })),
        )
        .returning();
      await ok("DELETE", `/api/resources/${r1.id}`);
      await ok("DELETE", `/api/arrangements/${arr.id}`);
      let trash = await ok("GET", "/api/media/trash");
      assert.deepEqual(
        trash.items
          .filter((t: any) => [arr.id, r1.id, r2.id].includes(t.id))
          .map((t: any) => t.kind),
        ["arrangement"],
      );
      await ok("POST", `/api/media/trash/arrangement/${arr.id}/restore`);
      let loaded = await ok("GET", `/api/songs/${song.id}`);
      assert.deepEqual(
        loaded.arrangements[0].resources.map((r: any) => r.id),
        [r2.id],
      );
      await ok("POST", `/api/media/trash/resource/${r1.id}/restore`);
      await ok("DELETE", `/api/songs/${song.id}`);
      assert.equal(
        (await ok("GET", "/api/media/trash")).items.find(
          (t: any) => t.id === song.id,
        ).kind,
        "song",
      );
      await ok("POST", `/api/media/trash/song/${song.id}/restore`);
      loaded = await ok("GET", `/api/songs/${song.id}`);
      assert.equal(loaded.arrangements[0].resources.length, 2);

      await ok("POST", "/api/people/users", {
        name: "media-only",
        password: "test-password-long",
        userType: "User",
        enabled: true,
        appAccess: ["media"],
      });
      const limited = (
        await ok("POST", "/api/auth/login", {
          name: "media-only",
          password: "test-password-long",
        })
      ).token;
      assert.deepEqual(
        await ok("GET", "/api/media/upload-limit", undefined, limited),
        {
          mediaUploadLimitMb: 1,
          stemZipUploadLimitMb: 4096,
        },
      );
      assert.equal(
        (
          await call(
            "PUT",
            "/api/settings/media",
            { mediaUploadLimitMb: 10 },
            limited,
          )
        ).statusCode,
        403,
      );
      await ok("DELETE", `/api/songs/${song.id}`);
      assert.equal(
        (await ok("GET", "/api/media/trash", undefined, limited)).items.some(
          (t: any) => t.id === song.id,
        ),
        false,
      );
      assert.equal(
        (
          await call(
            "POST",
            `/api/media/trash/song/${song.id}/restore`,
            undefined,
            limited,
          )
        ).statusCode,
        403,
      );
      await ok("POST", "/api/media/trash/empty", { confirm: true }, limited);
      assert.equal(
        (await ok("GET", "/api/media/trash")).items.some(
          (t: any) => t.id === song.id,
        ),
        true,
      );
      assert.equal(
        (await call("POST", "/api/media/trash/empty", {})).statusCode,
        400,
      );

      // Permanent selection deletion removes only the selected trash root, never active or unrelated rows.
      const single = await ok("POST", "/api/media/folders", {
        name: "Delete only me",
      });
      const keep = await ok("POST", "/api/media/folders", {
        name: "Keep in Trash",
      });
      await ok("POST", "/api/media/items/trash", {
        items: [
          { id: single.id, kind: "folder" },
          { id: keep.id, kind: "folder" },
        ],
      });
      assert.equal(
        (
          await call(
            "POST",
            "/api/media/trash/delete",
            { confirm: true, items: [{ id: song.id, kind: "song" }] },
            limited,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await call("POST", "/api/media/trash/delete", {
            confirm: true,
            items: [{ id: target.id, kind: "folder" }],
          })
        ).statusCode,
        404,
      );
      await ok("POST", "/api/media/trash/delete", {
        confirm: true,
        items: [{ id: single.id, kind: "folder" }],
      });
      const remaining = (await ok("GET", "/api/media/trash")).items;
      assert.ok(!remaining.some((i: any) => i.id === single.id));
      assert.ok(remaining.some((i: any) => i.id === keep.id));
      assert.ok(remaining.some((i: any) => i.id === song.id));
      await ok("POST", `/api/media/trash/folder/${keep.id}/restore`);

      // A service reference prevents irreversible song/arrangement removal.
      await ok("POST", `/api/media/trash/song/${song.id}/restore`);
      plan = await ok("POST", `/api/services/${plan.id}/items`, {
        revision: plan.revision,
        item: { kind: "song", arrangementId: arr.id },
      });
      await ok("DELETE", `/api/songs/${song.id}`);
      let result = await ok("POST", "/api/media/trash/empty", {
        confirm: true,
      });
      assert.deepEqual(result.blocked, ["Trash song"]);
      assert.ok(await stat(join(directory, key1)));
      await ok(
        "DELETE",
        `/api/services/${plan.id}/items/${plan.items.find((i: any) => i.arrangementId === arr.id).id}`,
        { revision: plan.revision },
      );
      await ok("DELETE", `/api/media/assets/${asset.id}`);
      result = await ok("POST", "/api/media/trash/empty", { confirm: true });
      assert.equal(result.pending, 0);
      assert.deepEqual(result.blocked, []);
      assert.equal((await ok("GET", "/api/media/trash")).items.length, 0);
      for (const file of [key1, key2, `projection/${asset.id}`])
        await assert.rejects(stat(join(directory, file)), { code: "ENOENT" });
      assert.equal((await app.inject(content)).statusCode, 404);
      assert.equal(
        (await app.inject({ url: "/api/media/trash" })).statusCode,
        401,
      );

      // Filesystem failures remain queued across requests and retry without resurrecting metadata.
      const retry = randomUUID();
      await mkdir(join(directory, retry));
      await c.db.insert(mediaFileDeletions).values({ key: retry });
      assert.equal(
        (await ok("POST", "/api/media/trash/empty", { confirm: true })).pending,
        1,
      );
      await rm(join(directory, retry), { recursive: true });
      await writeFile(join(directory, retry), "pending");
      assert.equal(
        (await ok("POST", "/api/media/trash/empty", { confirm: true })).pending,
        0,
      );
      assert.equal(
        (
          await c.db
            .select()
            .from(mediaFileDeletions)
            .where(eq(mediaFileDeletions.key, retry))
        ).length,
        0,
      );
    } finally {
      await app?.close();
      await c.close();
      await admin.db.execute(sql.raw(`drop database "${database}"`));
      await admin.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
