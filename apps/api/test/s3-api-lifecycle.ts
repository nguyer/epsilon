// Invoked by storage.test.ts against its local S3 protocol fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { connect, slideOperators } from "@church/database";
import { eq } from "drizzle-orm";
import { buildApp } from "./auth-fixture.js";
test("S3 projection upload, public ranges, restart, quota rejection, and permanent deletion", async () => {
  const connection = connect(process.env.TEST_DATABASE_URL!);
  const directory = await mkdtemp(join(tmpdir(), "s3-api-"));
  const name = "s3-" + randomUUID().slice(0, 12);
  let app = await buildApp(connection.db, directory);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVZkAAAAASUVORK5CYII=",
    "base64",
  );
  const upload = (token: string) =>
    app.inject({
      method: "POST",
      url: "/api/media/assets",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "multipart/form-data; boundary=s3-boundary",
      },
      payload: Buffer.concat([
        Buffer.from(
          '--s3-boundary\r\nContent-Disposition: form-data; name="file"; filename="photo.png"\r\nContent-Type: image/png\r\n\r\n',
        ),
        png,
        Buffer.from("\r\n--s3-boundary--\r\n"),
      ]),
    });
  try {
    const login = await app.inject({
      method: "POST",
      url: "/api/slides/auth/register",
      payload: { name, password: "s3-test-password-long" },
    });
    assert.equal(login.statusCode, 201);
    const token = login.json().token,
      headers = { authorization: `Bearer ${token}` };
    const response = await upload(token);
    assert.equal(response.statusCode, 201, response.body);
    const id = response.json().id;
    await app.close();
    app = await buildApp(connection.db, directory);
    const content = await app.inject(`/api/media/assets/${id}/content`);
    assert.deepEqual(content.rawPayload, png);
    const range = await app.inject({
      url: `/api/media/assets/${id}/content`,
      headers: { range: "bytes=1-4" },
    });
    assert.equal(range.statusCode, 206);
    assert.deepEqual(range.rawPayload, png.subarray(1, 5));
    process.env.MEDIA_QUOTA_BYTES = "1";
    try {
      assert.equal((await upload(token)).statusCode, 413);
    } finally {
      delete process.env.MEDIA_QUOTA_BYTES;
    }
    assert.equal(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/media/assets/${id}`,
          headers,
        })
      ).statusCode,
      200,
    );
    const deleted = await app.inject({
      method: "POST",
      url: "/api/media/trash/delete",
      headers,
      payload: { confirm: true, items: [{ id, kind: "media" }] },
    });
    assert.equal(deleted.statusCode, 200, deleted.body);
    assert.equal(
      (await app.inject(`/api/media/assets/${id}/content`)).statusCode,
      404,
    );
  } finally {
    await app.close();
    await connection.db
      .delete(slideOperators)
      .where(eq(slideOperators.name, name));
    await connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});
