import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { connect, mediaAssets, slideOperators } from "@church/database";
import { mediaType } from "../src/modules/media.js";
import { createVideoThumbnails } from "../src/modules/video-thumbnails.js";
import { buildApp } from "./auth-fixture.js";
const execute = promisify(execFile);
async function sampleVideo(path: string, webm = false) {
  await execute(
    "ffmpeg",
    [
      "-nostdin",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=0x3985cc:s=160x90:r=10",
      "-t",
      "0.3",
      "-c:v",
      webm ? "libvpx-vp9" : "libx264",
      "-threads",
      "1",
      "-pix_fmt",
      "yuv420p",
      "-y",
      path,
    ],
    { timeout: 20000 },
  );
}
test("Image and video thumbnails are real persisted JPEGs; concurrent requests share work and failures leave no partial files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "epsilon-thumbnails-"));
  try {
    await mkdir(join(directory, "projection"));
    const store = createVideoThumbnails(directory);
    for (const ext of ["mp4", "webm", "mov"]) {
      const webm = ext === "webm";
      const id = randomUUID(),
        source = join(directory, "source." + ext);
      await sampleVideo(source, webm);
      await writeFile(
        join(directory, "projection", id),
        await readFile(source),
      );
      const mime = ext === "mov" ? "video/quicktime" : "video/" + ext;
      assert.deepEqual(mediaType(await readFile(source)), {
        kind: "video",
        mime,
      });
      const video = { id, mime },
        first = store.get(video);
      assert.equal(store.get(video), first);
      const path = await first,
        bytes = await readFile(path),
        before = await stat(path);
      assert.deepEqual([...bytes.subarray(0, 3)], [255, 216, 255]);
      assert.equal(await store.get(video), path);
      assert.equal(
        (await stat(path)).mtimeMs,
        before.mtimeMs,
        "cached thumbnail is not rewritten",
      );
    }
    for (const [extension, mime] of [
      ["png", "image/png"],
      ["jpg", "image/jpeg"],
      ["gif", "image/gif"],
      ["webp", "image/webp"],
    ]) {
      const id = randomUUID();
      const source = join(directory, "source." + extension);
      await execute("ffmpeg", [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=blue:s=960x540",
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-y",
        source,
      ]);
      await writeFile(
        join(directory, "projection", id),
        await readFile(source),
      );
      const thumb = await store.get({ id, mime });
      assert.deepEqual(
        (await readFile(thumb)).subarray(0, 2),
        Buffer.from([255, 216]),
      );
      const { stdout } = await execute("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "stream=width,height",
        "-of",
        "csv=p=0",
        thumb,
      ]);
      assert.equal(stdout.trim(), "480,270");
    }
    const invalid = { id: randomUUID(), mime: "video/mp4" };
    await writeFile(join(directory, "projection", invalid.id), "invalid video");
    await assert.rejects(store.get(invalid));
    assert.ok(
      (await readdir(join(directory, "thumbnails"))).every((name) =>
        name.endsWith(".jpg"),
      ),
    );
    const rejectPublication = createVideoThumbnails(directory, async () => {
      throw new Error("Media deleted");
    });
    const id = randomUUID();
    await writeFile(
      join(directory, "projection", id),
      await readFile(join(directory, "source.mp4")),
    );
    await assert.rejects(
      rejectPublication.get({ id, mime: "video/mp4" }),
      /Media deleted/,
    );
    assert.ok(
      !(await readdir(join(directory, "thumbnails"))).some((name) =>
        name.startsWith(id),
      ),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test(
  "video uploads create public thumbnails; legacy videos generate on demand and permanent deletion removes previews",
  { skip: !process.env.TEST_DATABASE_URL },
  async () => {
    process.env.NODE_ENV = "test";
    const directory = await mkdtemp(join(tmpdir(), "epsilon-thumbnail-api-")),
      c = connect(process.env.TEST_DATABASE_URL!);
    const app = await buildApp(c.db, directory),
      username = "thumb-" + randomUUID().slice(0, 10);
    const ids: string[] = [];
    try {
      const token = (
        await app.inject({
          method: "POST",
          url: "/api/slides/auth/register",
          payload: { name: username, password: "thumbnail-test-password" },
        })
      ).json().token;
      const headers = { authorization: `Bearer ${token}` };
      const source = join(directory, "source.mp4");
      await sampleVideo(source);
      const bytes = await readFile(source),
        boundary = "thumbnail-test-upload";
      const upload = await app.inject({
        method: "POST",
        url: "/api/media/assets",
        headers: {
          ...headers,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="preview.mp4"\r\nContent-Type: video/mp4\r\n\r\n`,
          ),
          bytes,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
      assert.equal(upload.statusCode, 201, upload.body);
      const asset = upload.json();
      ids.push(asset.id);
      const path = join(directory, "thumbnails", `${asset.id}.jpg`),
        saved = await readFile(path);
      const thumb = await app.inject(`/api/media/assets/${asset.id}/thumbnail`);
      assert.equal(thumb.statusCode, 200);
      assert.equal(thumb.headers["content-type"], "image/jpeg");
      assert.match(String(thumb.headers["cache-control"]), /immutable/);
      assert.deepEqual(thumb.rawPayload, saved);
      await unlink(path);
      const results = await Promise.all([
        app.inject(`/api/media/assets/${asset.id}/thumbnail`),
        app.inject(`/api/media/assets/${asset.id}/thumbnail`),
      ]);
      for (const result of results) {
        assert.equal(result.statusCode, 200);
        assert.deepEqual(result.rawPayload, saved);
      }
      const png = join(directory, "still.png");
      await execute("ffmpeg", [
        "-loglevel",
        "error",
        "-i",
        source,
        "-frames:v",
        "1",
        "-threads",
        "1",
        png,
      ]);
      const image = await app.inject({
        method: "POST",
        url: "/api/media/assets",
        headers: {
          ...headers,
          "content-type": "multipart/form-data; boundary=" + boundary,
        },
        payload: Buffer.concat([
          Buffer.from(
            "--" +
              boundary +
              '\r\nContent-Disposition: form-data; name="file"; filename="still.png"\r\nContent-Type: image/png\r\n\r\n',
          ),
          await readFile(png),
          Buffer.from("\r\n--" + boundary + "--\r\n"),
        ]),
      });
      assert.equal(image.statusCode, 201, image.body);
      ids.push(image.json().id);
      const preview = await app.inject(
        "/api/media/assets/" + image.json().id + "/thumbnail",
      );
      assert.equal(preview.statusCode, 200);
      assert.equal(preview.headers["content-type"], "image/jpeg");
      assert.deepEqual(
        preview.rawPayload.subarray(0, 2),
        Buffer.from([255, 216]),
      );
      const rename = await app.inject({
        method: "PATCH",
        url: `/api/media/assets/${asset.id}`,
        headers,
        payload: { name: "Renamed.mp4" },
      });
      assert.equal(rename.statusCode, 200);
      assert.deepEqual(
        (await app.inject(`/api/media/assets/${asset.id}/thumbnail`))
          .rawPayload,
        saved,
      );
      assert.equal(
        (
          await app.inject({
            method: "DELETE",
            url: `/api/media/assets/${asset.id}`,
            headers,
          })
        ).statusCode,
        200,
      );
      assert.equal(
        (await app.inject(`/api/media/assets/${asset.id}/thumbnail`))
          .statusCode,
        200,
        "trashed videos keep existing previews",
      );
      const deleted = await app.inject({
        method: "POST",
        url: "/api/media/trash/delete",
        headers,
        payload: { confirm: true, items: [{ id: asset.id, kind: "media" }] },
      });
      assert.equal(deleted.statusCode, 200, deleted.body);
      assert.equal(deleted.json().pending, 0);
      await assert.rejects(stat(path), { code: "ENOENT" });
      assert.equal(
        (await app.inject(`/api/media/assets/${asset.id}/thumbnail`))
          .statusCode,
        404,
      );
    } finally {
      await app.close();
      for (const id of ids)
        await c.db.delete(mediaAssets).where(eq(mediaAssets.id, id));
      await c.db
        .delete(slideOperators)
        .where(eq(slideOperators.name, username));
      await c.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
