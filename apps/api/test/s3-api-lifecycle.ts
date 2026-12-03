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
test("S3 media lifecycle preserves public image and authenticated audio downloads", async () => {
  const connection = connect(process.env.TEST_DATABASE_URL!);
  const directory = await mkdtemp(join(tmpdir(), "s3-api-"));
  const name = "s3-" + randomUUID().slice(0, 12);
  let app = await buildApp(connection.db, directory);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVZkAAAAASUVORK5CYII=",
    "base64",
  );
  const upload = (token: string, data = png, mime = "image/png") =>
    app.inject({
      method: "POST",
      url: "/api/media/assets",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "multipart/form-data; boundary=s3-boundary",
      },
      payload: Buffer.concat([
        Buffer.from(
          `--s3-boundary\r\nContent-Disposition: form-data; name="file"; filename="upload"\r\nContent-Type: ${mime}\r\n\r\n`,
        ),
        data,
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
    // main added audio uploads with authentication and private cache headers.
    // These checks must survive the storage-adapter conflict resolution.
    const wav = Buffer.from(
      "524946462600000057415645666d74201000000001000100401f0000803e00000200100064617461020000000000",
      "hex",
    );
    const audio = await upload(token, wav, "audio/wav");
    assert.equal(audio.statusCode, 201, audio.body);
    assert.equal(audio.json().kind, "audio");
    const audioId = audio.json().id;
    const audioUrl = `/api/media/assets/${audioId}/content`;
    assert.equal((await app.inject(audioUrl)).statusCode, 401);
    assert.equal(
      (await app.inject({ url: audioUrl, headers: { range: "bytes=1-4" } }))
        .statusCode,
      401,
    );
    const audioContent = await app.inject({ url: audioUrl, headers });
    assert.equal(audioContent.statusCode, 200);
    assert.equal(audioContent.headers["cache-control"], "private, no-store");
    assert.deepEqual(audioContent.rawPayload, wav);
    const audioRange = await app.inject({
      url: audioUrl,
      headers: { ...headers, range: "bytes=1-4" },
    });
    assert.equal(audioRange.statusCode, 206);
    assert.deepEqual(audioRange.rawPayload, wav.subarray(1, 5));
    assert.equal(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/media/assets/${audioId}`,
          headers,
        })
      ).statusCode,
      200,
    );
    const audioDeleted = await app.inject({
      method: "POST",
      url: "/api/media/trash/delete",
      headers,
      payload: { confirm: true, items: [{ id: audioId, kind: "media" }] },
    });
    assert.equal(audioDeleted.statusCode, 200, audioDeleted.body);
  } finally {
    await app.close();
    await connection.db
      .delete(slideOperators)
      .where(eq(slideOperators.name, name));
    await connection.close();
    await rm(directory, { recursive: true, force: true });
  }
});
