import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, songs, services } from "@church/database";
import { eq } from "drizzle-orm";
import { buildApp } from "./auth-fixture.js";
test(
  "new songs get a Default arrangement and arrangement trash restores only its own resources",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const c = connect(process.env.TEST_DATABASE_URL!),
      dir = await mkdtemp(join(tmpdir(), "arrangement-trash-")),
      app = await buildApp(c.db, dir);
    let songId = "",
      serviceId = "";
    const call = async (method: any, url: string, payload?: unknown) => {
      const r = await app.inject({ method, url, payload: payload as any });
      assert.ok(r.statusCode < 400, r.body);
      return r.json();
    };
    try {
      const song = await call("POST", "/api/songs", {
        title: "Arrangement trash fixture",
      });
      songId = song.id;
      assert.equal(song.arrangements.length, 1);
      const arr = song.arrangements[0];
      assert.equal(arr.name, "Default");
      assert.equal(arr.timeSignature, "4/4");
      assert.equal(arr.chart, "");
      const upload = () =>
        app.inject({
          method: "POST",
          url: `/api/arrangements/${arr.id}/resources?kind=stem&source=self-recorded`,
          headers: {
            "content-type": "multipart/form-data; boundary=test-trash",
          },
          payload: Buffer.from(
            '--test-trash\r\nContent-Disposition: form-data; name="file"; filename="stem.wav"\r\nContent-Type: audio/wav\r\n\r\nRIFFtestWAVE\r\n--test-trash--\r\n',
          ),
        });
      const first = await upload(),
        second = await upload();
      assert.equal(first.statusCode, 201);
      assert.equal(second.statusCode, 201);
      const active = first.json(),
        alreadyTrashed = second.json();
      await call("DELETE", `/api/resources/${alreadyTrashed.id}`);
      let plan = await call("POST", "/api/services", {
        title: "Trash reference fixture",
        serviceDate: "2026-11-22",
      });
      serviceId = plan.id;
      plan = await call("POST", `/api/services/${plan.id}/items`, {
        revision: plan.revision,
        item: { kind: "song", arrangementId: arr.id },
      });
      await call("DELETE", `/api/arrangements/${arr.id}`);
      await call("DELETE", `/api/arrangements/${arr.id}`);
      let detail = await call("GET", `/api/songs/${songId}`);
      assert.equal(detail.arrangements.length, 0);
      assert.equal(detail.trashedArrangements.length, 1);
      assert.equal(detail.trashedArrangements[0].trashedResources.length, 2);
      assert.equal(
        (await app.inject(`/api/resources/${active.id}`)).statusCode,
        404,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/resources/${active.id}/restore`,
          })
        ).statusCode,
        404,
      );
      assert.equal((await upload()).statusCode, 404);
      assert.equal(
        (
          await app.inject({
            method: "PUT",
            url: `/api/arrangements/${arr.id}`,
            payload: { name: "Hidden", musicalKey: "G" },
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/services/${plan.id}/items`,
            payload: {
              revision: plan.revision,
              item: { kind: "song", arrangementId: arr.id },
            },
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (await call("GET", `/api/services/${plan.id}`)).items[0].arrangementId,
        arr.id,
      );
      await call("POST", `/api/arrangements/${arr.id}/restore`);
      detail = await call("GET", `/api/songs/${songId}`);
      assert.equal(detail.arrangements.length, 1);
      assert.equal(detail.trashedArrangements.length, 0);
      assert.deepEqual(
        detail.arrangements[0].resources.map((r: any) => r.id),
        [active.id],
      );
      assert.deepEqual(
        detail.arrangements[0].trashedResources.map((r: any) => r.id),
        [alreadyTrashed.id],
      );
      assert.equal(
        (await app.inject(`/api/resources/${active.id}`)).body,
        "RIFFtestWAVE",
      );
      assert.equal(
        (await app.inject(`/api/resources/${alreadyTrashed.id}`)).statusCode,
        404,
      );
      await call("POST", `/api/arrangements/${arr.id}/restore`);
      detail = await call("GET", `/api/songs/${songId}`);
      assert.equal(detail.arrangements[0].trashedResources.length, 1);
      await call("POST", `/api/resources/${alreadyTrashed.id}/restore`);
      assert.equal(
        (await app.inject(`/api/resources/${alreadyTrashed.id}`)).statusCode,
        200,
      );
      const alternate = await call(
        "POST",
        `/api/songs/${songId}/arrangements`,
        { name: "Alternate", musicalKey: "C" },
      );
      await call("DELETE", `/api/arrangements/${alternate.id}`);
      await call("DELETE", `/api/resources/${alreadyTrashed.id}`);
      await call("DELETE", `/api/songs/${songId}`);
      assert.equal(
        (await call("GET", "/api/songs")).some((s: any) => s.id === songId),
        false,
      );
      assert.equal(
        (await call("GET", "/api/songs?trashed=true")).some(
          (s: any) => s.id === songId,
        ),
        true,
      );
      assert.equal((await app.inject(`/api/songs/${songId}`)).statusCode, 404);
      assert.equal(
        (await app.inject(`/api/resources/${active.id}`)).statusCode,
        404,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/arrangements/${alternate.id}/restore`,
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/resources/${active.id}/restore`,
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/songs/${songId}/arrangements`,
            payload: { name: "Hidden", musicalKey: "G" },
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (
          await app.inject({
            method: "POST",
            url: `/api/services/${plan.id}/items`,
            payload: {
              revision: plan.revision,
              item: { kind: "song", arrangementId: arr.id },
            },
          })
        ).statusCode,
        404,
      );
      assert.equal(
        (await call("GET", `/api/services/${plan.id}`)).items[0].arrangementId,
        arr.id,
      );
      await call("POST", `/api/songs/${songId}/restore`);
      detail = await call("GET", `/api/songs/${songId}`);
      assert.deepEqual(
        detail.arrangements.map((a: any) => a.id),
        [arr.id],
      );
      assert.deepEqual(
        detail.trashedArrangements.map((a: any) => a.id),
        [alternate.id],
      );
      assert.deepEqual(
        detail.arrangements[0].resources.map((r: any) => r.id),
        [active.id],
      );
      assert.deepEqual(
        detail.arrangements[0].trashedResources.map((r: any) => r.id),
        [alreadyTrashed.id],
      );
      assert.equal(
        (await app.inject(`/api/resources/${active.id}`)).statusCode,
        200,
      );
    } finally {
      await app.close();
      if (serviceId)
        await c.db.delete(services).where(eq(services.id, serviceId));
      if (songId) await c.db.delete(songs).where(eq(songs.id, songId));
      await c.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
);
