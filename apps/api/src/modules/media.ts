import {
  createMediaStorage,
  temporaryMediaFile,
  materialize,
} from "../storage.js";
import { enforceStorageQuota } from "../storage-quota.js";
import { createVideoThumbnails } from "./video-thumbnails.js";
import { looksLikeSvg, prepareSvg, svgMaxBytes, svgPolicy } from "./svg.js";
import { getMediaUploadSettings } from "./media-upload-settings.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { mediaAssets, mediaFolders, type Database } from "@church/database";
import { eq, isNull, asc, and, sql } from "drizzle-orm";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { mkdir, stat, readFile, writeFile, rename } from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform, type Readable } from "node:stream";
import type { MediaAssetReference } from "@church/slides-model";
const uuid = z.string().uuid();
const folderQuery = z
  .object({
    folderId: uuid.optional(),
    kind: z
      .enum(["all", "slides", "visual", "image", "video", "audio"])
      .default("all"),
  })
  .strict();
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
export function mediaType(bytes: Buffer) {
  if (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return { kind: "image", mime: "image/png" };
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return { kind: "image", mime: "image/jpeg" };
  if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)))
    return { kind: "image", mime: "image/gif" };
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return { kind: "image", mime: "image/webp" };
  if (bytes.toString("latin1", 4, 12) === "ftypqt  ")
    return { kind: "video", mime: "video/quicktime" };
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 4, 8) === "ftyp" &&
    /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV)/.test(
      bytes.toString("ascii", 8, 12),
    )
  )
    return { kind: "video", mime: "video/mp4" };
  if (
    bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) &&
    bytes.includes(Buffer.from("webm"))
  )
    return { kind: "video", mime: "video/webm" };
  if (/^%PDF-[0-9]\.[0-9]/.test(bytes.toString("ascii", 0, 8)))
    return { kind: "pdf", mime: "application/pdf" };
  if (looksLikeSvg(bytes)) return { kind: "image", mime: "image/svg+xml" };
  if (
    bytes.length >= 20 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WAVE"
  )
    return { kind: "audio", mime: "audio/wav" };
  if (bytes.toString("ascii", 0, 4) === "fLaC")
    return { kind: "audio", mime: "audio/flac" };
  if (
    bytes.toString("ascii", 0, 4) === "OggS" &&
    (bytes.includes(Buffer.from("OpusHead")) ||
      bytes.includes(Buffer.from("vorbis")))
  )
    return { kind: "audio", mime: "audio/ogg" };
  if (
    bytes.toString("ascii", 0, 3) === "ID3" ||
    (bytes[0] === 0xff &&
      (bytes[1] & 0xe0) === 0xe0 &&
      (bytes[1] & 0x06) !== 0 &&
      (bytes[1] & 0x18) !== 0x08)
  )
    return { kind: "audio", mime: "audio/mpeg" };
  if (bytes.toString("ascii", 4, 12) === "ftypM4A ")
    return { kind: "audio", mime: "audio/mp4" };
  return null;
}
export async function validateMedia(
  db: Database,
  refs: (MediaAssetReference | undefined)[],
) {
  const unique = new Map(
    refs
      .filter((r): r is MediaAssetReference => !!r)
      .map((r) => [r.id + ":" + r.kind, r]),
  );
  for (const ref of unique.values()) {
    const [asset] = await db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, ref.id));
    if (!asset || asset.kind !== ref.kind)
      throw fail(400, "The selected media is unavailable. Choose it again.");
  }
}
export async function mediaLibrary(
  app: FastifyInstance,
  db: Database,
  mediaDir: string,
  operator: (req: FastifyRequest) => Promise<unknown>,
) {
  const storage = createMediaStorage(mediaDir);
  const thumbnails = createVideoThumbnails(
    mediaDir,
    async (id, temporary, destination) => {
      // Serialize publication with permanent deletion, so a finished job cannot leave an orphan.
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
        if (
          !(
            await tx
              .select({ id: mediaAssets.id })
              .from(mediaAssets)
              .where(eq(mediaAssets.id, id))
          ).length
        )
          throw fail(404, "Media not found.");
        await rename(temporary, destination);
      });
    },
    async (video, signal) =>
      materialize(storage, `projection/${video.id}`, signal),
  );
  app.addHook("preClose", () => thumbnails.close());
  app.get<{ Params: { id: string } }>(
    "/api/media/assets/:id/thumbnail",
    async (req, reply) => {
      const id = uuid.parse(req.params.id);
      const [asset] = await db
        .select()
        .from(mediaAssets)
        .where(eq(mediaAssets.id, id));
      if (!asset || (asset.kind !== "video" && asset.kind !== "image"))
        throw fail(404, "Thumbnail unavailable.");
      let path: string;
      try {
        path = await thumbnails.get(asset);
      } catch {
        throw fail(404, "Thumbnail unavailable.");
      }
      const file = await stat(path).catch(() => null);
      if (!file) throw fail(404, "Thumbnail unavailable.");
      return reply
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Length", file.size)
        .type("image/jpeg")
        .send(createReadStream(path));
    },
  );

  async function folder(id?: string | null) {
    if (!id) return;
    const [row] = await db
      .select()
      .from(mediaFolders)
      .where(and(eq(mediaFolders.id, id), isNull(mediaFolders.deletedAt)));
    if (!row) throw fail(404, "Folder not found.");
  }
  app.get("/api/media/upload-limit", async (req, reply) => {
    await operator(req);
    reply.header("Cache-Control", "no-store");
    return getMediaUploadSettings(db);
  });
  app.get("/api/media/catalog", async (req) => {
    await operator(req);
    const [folders, assets, limits] = await Promise.all([
      db
        .select({
          id: mediaFolders.id,
          name: mediaFolders.name,
          parentId: mediaFolders.parentId,
        })
        .from(mediaFolders)
        .where(isNull(mediaFolders.deletedAt))
        .orderBy(asc(mediaFolders.name)),
      db
        .select({
          id: mediaAssets.id,
          name: mediaAssets.name,
          folderId: mediaAssets.folderId,
          kind: mediaAssets.kind,
          mime: mediaAssets.mime,
          bytes: mediaAssets.bytes,
        })
        .from(mediaAssets)
        .where(isNull(mediaAssets.deletedAt))
        .orderBy(asc(mediaAssets.name)),
      getMediaUploadSettings(db),
    ]);
    return { folders, assets, ...limits };
  });
  app.get("/api/media", async (req) => {
    await operator(req);
    const query = folderQuery.parse(req.query);
    await folder(query.folderId);
    const folders = await db
      .select()
      .from(mediaFolders)
      .where(
        and(
          isNull(mediaFolders.deletedAt),
          query.folderId
            ? eq(mediaFolders.parentId, query.folderId)
            : isNull(mediaFolders.parentId),
        ),
      )
      .orderBy(asc(mediaFolders.name));
    const assets = await db
      .select()
      .from(mediaAssets)
      .where(
        and(
          isNull(mediaAssets.deletedAt),
          query.folderId
            ? eq(mediaAssets.folderId, query.folderId)
            : isNull(mediaAssets.folderId),
        ),
      )
      .orderBy(asc(mediaAssets.name));
    const breadcrumbs: { id: string; name: string }[] = [];
    let cursor = query.folderId;
    while (cursor) {
      const [row] = await db
        .select()
        .from(mediaFolders)
        .where(eq(mediaFolders.id, cursor));
      if (!row) break;
      breadcrumbs.unshift({ id: row.id, name: row.name });
      cursor = row.parentId ?? undefined;
    }
    return {
      folders,
      assets: assets.filter(
        (a) =>
          query.kind === "all" ||
          a.kind === query.kind ||
          (query.kind === "slides" && a.kind !== "audio") ||
          (query.kind === "visual" &&
            (a.kind === "image" || a.kind === "video")),
      ),
      breadcrumbs,
    };
  });
  app.post("/api/media/folders", async (req, reply) => {
    await operator(req);
    const data = z
      .object({
        id: z.uuidv4().optional(),
        parentId: uuid.nullable().default(null),
        name: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .refine(
            (v) => !/[\\/\x00-\x1f]/.test(v),
            "Use a folder name without slashes.",
          ),
      })
      .strict()
      .parse(req.body);
    await folder(data.parentId);
    try {
      const row = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
        if (
          data.parentId &&
          !(
            await tx
              .select()
              .from(mediaFolders)
              .where(
                and(
                  eq(mediaFolders.id, data.parentId),
                  isNull(mediaFolders.deletedAt),
                ),
              )
          ).length
        )
          throw fail(404, "Folder not found.");
        const [created] = await tx
          .insert(mediaFolders)
          .values(data)
          .returning();
        return created;
      });
      return reply.code(201).send(row);
    } catch (e) {
      if ((e as any).code === "23505" || (e as any).cause?.code === "23505")
        throw fail(409, "A folder with that name already exists here.");
      throw e;
    }
  });
  app.post("/api/media/assets", async (req, reply) => {
    await operator(req);
    const { folderId, id } = z
      .object({ folderId: uuid.optional(), id: z.uuidv4().optional() })
      .strict()
      .parse(req.query);
    await folder(folderId);
    const { mediaUploadLimitMb } = await getMediaUploadSettings(db);
    const limit = mediaUploadLimitMb * 1024 * 1024;
    const file = await req.file({
      // Busboy marks a file truncated as soon as it reaches the parser limit.
      limits: { fileSize: limit + 1 },
      throwFileSizeLimit: false,
    });
    if (!file)
      throw fail(400, "Choose an image, video, PDF or audio file to upload.");
    return reply
      .code(201)
      .send(await saveUpload(file, folderId, limit, false, id));
  });
  async function saveUpload(
    file: {
      file: Readable & { truncated?: boolean };
      filename: string;
      mimetype: string;
    },
    folderId: string | undefined,
    limit: number,
    visualOnly: boolean,
    requestedId?: string,
  ) {
    const id = requestedId ?? randomUUID();
    let wrote = false;
    const temporary = await temporaryMediaFile();
    const path = temporary.path;
    let bytes = 0,
      prefix = Buffer.alloc(0);
    try {
      await mkdir(join(mediaDir, "projection"), { recursive: true });
      await pipeline(
        file.file,
        new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            bytes += chunk.length;
            if (bytes > limit && visualOnly)
              return callback(fail(413, "File exceeds the upload size limit."));
            if (prefix.length < 4096)
              prefix = Buffer.concat([
                prefix,
                chunk.subarray(0, 4096 - prefix.length),
              ]);
            callback(null, chunk);
          },
        }),
        createWriteStream(path, { flags: "wx" }),
      );
      if (file.file.truncated || bytes > limit)
        throw fail(413, "File exceeds the upload size limit.");
      let type = mediaType(prefix);
      if (
        type?.mime === "image/svg+xml" ||
        (!type &&
          (file.mimetype === "image/svg+xml" || /\.svg$/i.test(file.filename)))
      ) {
        if (bytes > svgMaxBytes)
          throw fail(415, "SVG files must be 5 MB or smaller.");
        const cleaned = prepareSvg(await readFile(path));
        await writeFile(path, cleaned);
        bytes = cleaned.length;
        if (bytes > limit)
          throw fail(413, "File exceeds the upload size limit.");
        type = { kind: "image", mime: "image/svg+xml" };
      }
      if (!type || !bytes)
        throw fail(
          415,
          "Choose a PNG, JPEG, GIF, WebP, SVG, MOV, MP4, WebM, PDF, MP3, WAV, M4A, FLAC or Ogg audio file.",
        );
      if (visualOnly && type.kind !== "image" && type.kind !== "video")
        throw fail(415, "Choose a background image or video.");
      const name =
        file.filename
          .split(/[\\/]/)
          .at(-1)
          ?.replace(/[\x00-\x1f]/g, "")
          .slice(0, 200) || "Untitled media";
      // Reserve client-generated IDs before writing. A replay must never
      // overwrite or delete an existing object's bytes.
      const upload = async () => {
        wrote = true;
        await storage.putFile(`projection/${id}`, path, type!.mime);
      };
      if (!requestedId) await upload();
      const asset = await db.transaction(async (tx) => {
        await enforceStorageQuota(tx, bytes);
        await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
        if (
          folderId &&
          !(
            await tx
              .select()
              .from(mediaFolders)
              .where(
                and(
                  eq(mediaFolders.id, folderId),
                  isNull(mediaFolders.deletedAt),
                ),
              )
          ).length
        )
          throw fail(404, "Folder not found.");
        const [created] = await tx
          .insert(mediaAssets)
          .values({ id, folderId: folderId ?? null, name, bytes, ...type! })
          .onConflictDoNothing()
          .returning();
        if (!created) throw fail(409, "Media already exists.");
        if (requestedId) await upload();
        return created;
      });
      if (asset.kind === "video") {
        try {
          await thumbnails.get(asset);
        } catch {
          app.log.warn(
            { mediaId: asset.id },
            "Video thumbnail generation failed",
          );
        }
      }
      return asset;
    } catch (e) {
      if (wrote) await storage.delete(`projection/${id}`).catch(() => {});
      throw e;
    } finally {
      await temporary.release();
    }
  }
  async function uploadBackground(
    filename: string,
    folderId: string | undefined,
    open: (limit: number) => Promise<Readable>,
  ) {
    await folder(folderId);
    const { mediaUploadLimitMb } = await getMediaUploadSettings(db);
    const limit = mediaUploadLimitMb * 1024 * 1024;
    const stream = await open(limit);
    try {
      return await saveUpload(
        { file: stream, filename, mimetype: "" },
        folderId,
        limit,
        true,
      );
    } finally {
      stream.destroy();
    }
  }
  app.get<{ Params: { id: string } }>(
    "/api/media/assets/:id/audio",
    async (req) => {
      await operator(req);
      const [asset] = await db
        .select({ id: mediaAssets.id, name: mediaAssets.name })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, uuid.parse(req.params.id)),
            eq(mediaAssets.kind, "audio"),
          ),
        );
      if (!asset) throw fail(404, "Audio track is unavailable.");
      return asset;
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/media/assets/:id/content",
    async (req, reply) => {
      const id = uuid.parse(req.params.id),
        [asset] = await db
          .select()
          .from(mediaAssets)
          .where(eq(mediaAssets.id, id));
      if (!asset) throw fail(404, "Media not found.");
      if (asset.kind === "audio") await operator(req);
      const key = `projection/${id}`;
      const file = await storage
        .size(key)
        .then((size) => ({ size }))
        .catch((error) => {
          if (
            error.code === "ENOENT" ||
            error.$metadata?.httpStatusCode === 404
          )
            return null;
          throw error;
        });
      if (!file) throw fail(404, "Media file not found.");
      reply
        .header("Content-Type", asset.mime)
        .header("X-Content-Type-Options", "nosniff")
        .header("Accept-Ranges", "bytes")
        .header(
          "Cache-Control",
          asset.kind === "audio"
            ? "private, no-store"
            : "public, max-age=31536000, immutable",
        );
      if (asset.mime === "application/pdf")
        reply.header("Content-Disposition", "attachment");
      if (asset.mime === "image/svg+xml")
        reply.header("Content-Security-Policy", svgPolicy);
      const range = req.headers.range;
      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        let start = 0,
          end = file.size - 1;
        if (match && (match[1] || match[2])) {
          if (match[1]) {
            start = Number(match[1]);
            if (match[2]) end = Math.min(end, Number(match[2]));
          } else start = Math.max(0, file.size - Number(match[2]));
        } else
          return reply
            .header("Content-Range", `bytes */${file.size}`)
            .code(416)
            .send();
        if (
          !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end) ||
          start > end ||
          start >= file.size
        )
          return reply
            .header("Content-Range", `bytes */${file.size}`)
            .code(416)
            .send();
        reply
          .code(206)
          .header("Content-Range", `bytes ${start}-${end}/${file.size}`)
          .header("Content-Length", end - start + 1);
        return reply.send(await storage.read(key, { start, end }));
      }
      reply.header("Content-Length", file.size);
      return reply.send(await storage.read(key));
    },
  );
  return uploadBackground;
}
export type UploadBackground = Awaited<ReturnType<typeof mediaLibrary>>;
