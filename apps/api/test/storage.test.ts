import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { S3Client } from "@aws-sdk/client-s3";
import {
  FilesystemStorage,
  S3Storage,
  materialize,
  type MediaStorage,
} from "../src/storage.js";
const key = "12345678-1234-1234-1234-123456789abc";
async function bytes(stream: AsyncIterable<Buffer | string>) {
  const buffers: Buffer[] = [];
  for await (const chunk of stream) buffers.push(Buffer.from(chunk));
  return Buffer.concat(buffers);
}
async function contract(storage: MediaStorage, file: string) {
  await storage.putFile(key, file, "audio/wav");
  assert.equal(await storage.size(key), 10);
  assert.equal((await bytes(await storage.read(key))).toString(), "0123456789");
  assert.equal(
    (await bytes(await storage.read(key, { start: 2, end: 5 }))).toString(),
    "2345",
  );
  const temporary = await materialize(storage, key);
  assert.equal((await readFile(temporary.path)).toString(), "0123456789");
  await temporary.release();
  await assert.rejects(storage.putFile("../outside", file, "text/plain"));
  await assert.rejects(storage.read("/absolute"));
  await assert.rejects(storage.delete("projection/../../outside"));
  await storage.delete(key);
  await storage.delete(key);
  await assert.rejects(storage.size(key));
}
test("filesystem storage contract preserves keys, range reads and local materialization", async () => {
  const directory = await mkdtemp(join(tmpdir(), "storage-"));
  try {
    const file = join(directory, "upload");
    await writeFile(file, "0123456789");
    const storage = new FilesystemStorage(join(directory, "media"));
    await contract(storage, file);
    await storage.putFile(key, file, "audio/wav");
    await assert.rejects(storage.putFile(key, file, "audio/wav"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
test("S3 SDK streams uploads and ranges against a local HTTP protocol fixture", async () => {
  const objects = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    const path = req.url!.split("?")[0];
    assert.ok(path.startsWith("/bucket/church/"));
    if (req.method === "PUT") {
      if (objects.has(path)) {
        res.writeHead(412);
        res.end();
        return;
      }
      objects.set(path, await bytes(req));
      res.writeHead(200, { ETag: '"test"' });
      res.end();
      return;
    }
    if (req.method === "DELETE") {
      objects.delete(path);
      res.writeHead(204);
      res.end();
      return;
    }
    const object = objects.get(path);
    if (!object) {
      res.writeHead(404);
      res.end();
      return;
    }
    const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
    const body = match
      ? object.subarray(Number(match[1]), Number(match[2]) + 1)
      : object;
    res.writeHead(match ? 206 : 200, {
      "Content-Length": body.length,
      ...(match
        ? { "Content-Range": `bytes ${match[1]}-${match[2]}/${object.length}` }
        : {}),
    });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  const client = new S3Client({
    endpoint: `http://127.0.0.1:${address.port}`,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 1,
  });
  const directory = await mkdtemp(join(tmpdir(), "s3-test-"));
  try {
    const file = join(directory, "upload");
    await writeFile(file, "0123456789");
    await contract(new S3Storage(client, "bucket", "church/"), file);
    assert.equal(objects.size, 0);
    if (process.env.TEST_DATABASE_URL) {
      const childEnv = { ...process.env };
      delete childEnv.NODE_TEST_CONTEXT;
      const result = await promisify(execFile)(
        process.execPath,
        [
          "--import",
          "tsx",
          "--test",
          "apps/api/test/library.test.ts",
          "apps/api/test/s3-api-lifecycle.ts",
        ],
        {
          cwd: fileURLToPath(new URL("../../../", import.meta.url)),
          env: {
            ...childEnv,
            NODE_ENV: "test",
            MEDIA_STORAGE_DRIVER: "s3",
            S3_ENDPOINT: `http://127.0.0.1:${address.port}`,
            S3_REGION: "us-east-1",
            S3_BUCKET: "bucket",
            S3_PREFIX: "church/",
            S3_FORCE_PATH_STYLE: "true",
            S3_ACCESS_KEY_ID: "test",
            S3_SECRET_ACCESS_KEY: "test",
          },
          timeout: 60000,
        },
      );
      assert.match(result.stdout, /fail 0/);
      assert.equal(
        [...objects.keys()].some((key) => key.includes("/projection/")),
        false,
        "Permanent deletion and quota rejection remove projection objects",
      );
    }
  } finally {
    client.destroy();
    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve())),
    );
    await rm(directory, { recursive: true, force: true });
  }
});
