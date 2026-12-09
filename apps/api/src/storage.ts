import { createReadStream, createWriteStream, constants } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, stat, unlink } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { booleanSetting } from "./runtime-config.js";

export type ByteRange = { start: number; end: number };
export interface MediaStorage {
  putFile(key: string, path: string, mime: string): Promise<void>;
  size(key: string): Promise<number>;
  read(key: string, range?: ByteRange, signal?: AbortSignal): Promise<Readable>;
  delete(key: string): Promise<void>;
}
export function validateStorageKey(key: string): string {
  if (
    !/^(?:[0-9a-f-]{36}|projection\/[0-9a-f-]{36}|thumbnails\/[0-9a-f-]{36}\.jpg)$/.test(
      key,
    )
  )
    throw new Error("Invalid media storage key");
  return key;
}
export class FilesystemStorage implements MediaStorage {
  constructor(private readonly directory: string) {}
  private path(key: string) {
    return join(this.directory, validateStorageKey(key));
  }
  async putFile(key: string, path: string, _mime: string) {
    const destination = this.path(key);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(path, destination, constants.COPYFILE_EXCL);
  }
  async size(key: string) {
    return (await stat(this.path(key))).size;
  }
  async read(key: string, range?: ByteRange, signal?: AbortSignal) {
    return createReadStream(this.path(key), { ...range, signal });
  }
  async delete(key: string) {
    await unlink(this.path(key)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
}
export class S3Storage implements MediaStorage {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly prefix = "",
  ) {
    if (
      !bucket ||
      (prefix && !/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/$/.test(prefix))
    )
      throw new Error(
        "S3_BUCKET is required; S3_PREFIX must contain safe segments and end in /",
      );
  }
  private key(key: string) {
    return this.prefix + validateStorageKey(key);
  }
  async putFile(key: string, path: string, mime: string) {
    const body = createReadStream(path);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: this.key(key),
          Body: body,
          ContentType: mime,
          ContentLength: (await stat(path)).size,
          IfNoneMatch: "*",
        }),
      );
    } finally {
      body.destroy();
    }
  }
  async size(key: string) {
    const result = await this.client.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: this.key(key) }),
    );
    if (result.ContentLength === undefined)
      throw new Error("Missing object size");
    return result.ContentLength;
  }
  async read(key: string, range?: ByteRange, signal?: AbortSignal) {
    const result = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: this.key(key),
        Range: range ? `bytes=${range.start}-${range.end}` : undefined,
      }),
      { abortSignal: signal },
    );
    if (!(result.Body instanceof Readable))
      throw new Error("Missing object stream");
    return result.Body;
  }
  async delete(key: string) {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: this.key(key) }),
    );
  }
}
export function createMediaStorage(directory: string): MediaStorage {
  const driver = process.env.MEDIA_STORAGE_DRIVER ?? "filesystem";
  if (driver === "filesystem") return new FilesystemStorage(directory);
  if (driver !== "s3")
    throw new Error("MEDIA_STORAGE_DRIVER must be filesystem or s3");
  if (!process.env.S3_REGION) throw new Error("S3_REGION is required");
  const accessKeyId = process.env.S3_ACCESS_KEY_ID,
    secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
  if (!!accessKeyId !== !!secretAccessKey)
    throw new Error("Both S3 credential settings are required together");
  if (process.env.S3_SESSION_TOKEN && !accessKeyId)
    throw new Error("S3_SESSION_TOKEN requires explicit S3 credentials");
  return new S3Storage(
    new S3Client({
      region: process.env.S3_REGION,
      endpoint: process.env.S3_ENDPOINT,
      forcePathStyle: booleanSetting("S3_FORCE_PATH_STYLE"),
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      credentials:
        accessKeyId && secretAccessKey
          ? {
              accessKeyId,
              secretAccessKey,
              sessionToken: process.env.S3_SESSION_TOKEN,
            }
          : undefined,
      requestHandler: { connectionTimeout: 5000, requestTimeout: 120000 },
    }),
    process.env.S3_BUCKET ?? "",
    process.env.S3_PREFIX ?? "",
  );
}
// Local staging keeps metadata parsing and FFmpeg independent of the backing store.
export async function temporaryMediaFile() {
  const directory = await mkdtemp(join(tmpdir(), "epsilon-media-"));
  return {
    path: join(directory, "content"),
    release: () => rm(directory, { recursive: true, force: true }),
  };
}
export async function materialize(
  storage: MediaStorage,
  key: string,
  signal?: AbortSignal,
) {
  const temporary = await temporaryMediaFile();
  try {
    await pipeline(
      await storage.read(key, undefined, signal),
      createWriteStream(temporary.path, { flags: "wx" }),
      { signal },
    );
    return temporary;
  } catch (e) {
    await temporary.release();
    throw e;
  }
}
