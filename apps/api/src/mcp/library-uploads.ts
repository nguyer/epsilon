import { stemZipLimit, audioFormats, isZip } from "../modules/stem-archive.js";
import type { Readable } from "node:stream";
import { and, eq, lt, gt } from "drizzle-orm";
import { z } from "zod";
import { mcpUploads as jobs, type Database } from "@church/database";
import { musicalKeyInput, resourceKind } from "@church/music-model";
import {
  resourceOwner,
  resourceLimit,
  saveResources,
  saveAlbumArt,
} from "../modules/library.js";
import { squarePhotoLimit } from "../modules/profile-photo.js";
import { RequestError } from "../modules/planning.js";
import type { MediaStorage } from "../storage.js";
import { openFile, uploadInput } from "./upload.js";
import { digest, random } from "./management.js";
import { uploadAuthorized } from "./oauth.js";
import type { Tx } from "./previews.js";

export const batchTool = "upload_library_resources";
export const linkTool = "import_stems_from_urls";
export const statusTool = "get_upload_status";
export const batchInput = z.strictObject({
  requestId: z
    .uuid()
    .describe(
      "Generate a new UUID per batch. Reuse only for an identical retry.",
    ),
  arrangementId: z.uuid().optional(),
  padId: z.uuid().optional(),
  kind: resourceKind.describe(
    "pdf for charts, practice for complete tracks, stem for multitracks or pad parts.",
  ),
  musicalKey: musicalKeyInput,
  files: z.array(uploadInput.shape.file).min(1).max(64),
  confirmed: z
    .literal(true)
    .describe("Only after the user approves the files, target, key and type."),
});
// Plain strings keep links from other tools out of ChatGPT's file picker.
export const linkInput = z.strictObject({
  requestId: batchInput.shape.requestId,
  arrangementId: z.uuid().describe("Existing arrangement ID from get_song."),
  musicalKey: musicalKeyInput,
  sources: z
    .array(
      z.strictObject({
        filename: z
          .string()
          .trim()
          .min(1)
          .max(255)
          .describe(
            "Original filename with extension, used for stem classification.",
          ),
        url: z
          .url({ protocol: /^https$/ })
          .max(16384)
          .refine((value) => {
            if (!URL.canParse(value)) return false;
            const url = new URL(value);
            return !url.username && !url.password && !url.hash && !url.port;
          }, "Use a direct HTTPS download URL without embedded credentials, port or fragment.")
          .describe(
            "Temporary direct HTTPS download link from the user or an authorized file provider. Preserve the signed query string.",
          ),
      }),
    )
    .min(1)
    .max(64),
  confirmed: batchInput.shape.confirmed,
});
export const prepareTool = "prepare_widget_upload";
export const widgetInput = batchInput.extend({
  kind: z.union([resourceKind, z.literal("albumArt")]),
});
export const directInput = widgetInput
  .omit({ files: true })
  .extend({ filename: z.string().trim().min(1).max(255) });
type Batch = z.infer<typeof widgetInput>;
export function linkBatch({
  sources,
  ...target
}: z.infer<typeof linkInput>): Batch {
  return {
    ...target,
    kind: "stem",
    files: sources.map(({ filename, url }) => ({
      file_name: filename,
      download_url: url,
      file_id: "url:" + digest(url),
    })),
  };
}
type Job = typeof jobs.$inferSelect;
const formats = new Map(audioFormats);
formats.set("pdf", "application/pdf");
formats.set("zip", "application/zip");
function describe(job: Job) {
  const interrupted = Date.now() - job.updatedAt.getTime() > 10 * 60_000;
  const files = job.files.map((f) =>
    interrupted && f.state !== "saved" && f.state !== "failed"
      ? {
          ...f,
          state: "failed",
          error: "Transfer interrupted. Resubmit this file.",
        }
      : f,
  );
  const saved = files.filter((f) => f.state === "saved").length;
  const failed = files.filter((f) => f.state === "failed").length;
  return {
    batchId: job.id,
    ...(job.fingerprint.startsWith("device:") ? { awaitingDevice: true } : {}),
    target: job.target,
    total: files.length,
    saved,
    failed,
    done: saved + failed === files.length,
    bytes: files.reduce((sum, f) => sum + f.bytes, 0),
    files,
  };
}
export async function uploadStatus(db: Database, grantId: string, id: string) {
  const [job] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.grantId, grantId), eq(jobs.id, id)));
  return job && describe(job);
}

export async function uploadAlbumArt(
  db: Database,
  grantId: string,
  arrangementId: string,
  source: { download_url: string } | { stream: Readable },
  saved?: (tx: Tx, bytes: number) => Promise<void>,
) {
  const authorize = async () => {
    if (!(await uploadAuthorized(db, grantId)))
      throw new RequestError(403, "Upload permission expired.");
  };
  await authorize();
  if (!(await resourceOwner(db, false, arrangementId)))
    throw new RequestError(404, "Arrangement not found");
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    const stream =
      "stream" in source
        ? source.stream
        : await openFile(source.download_url, squarePhotoLimit);
    for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > squarePhotoLimit) {
        if ("stream" in source) stream.resume();
        else stream.destroy();
        throw new RequestError(413, "Album art must be 5 MB or smaller.");
      }
      chunks.push(chunk);
    }
    return await saveAlbumArt(db, arrangementId, Buffer.concat(chunks), {
      authorize,
      saved: async (tx) => {
        await saved?.(tx, size);
      },
    });
  } catch (error) {
    if (error instanceof RequestError) throw error;
    const code = (error as { statusCode?: number }).statusCode;
    if (code === 415 || code === 400)
      throw new RequestError(400, "Choose a valid PNG, JPEG or WebP image.");
    throw error;
  }
}
function failure(error: unknown) {
  if (error instanceof RequestError && /ZIP|album art|PNG/i.test(error.message))
    return error.message;
  const status = (error as { statusCode?: number })?.statusCode;
  if (status === 413) return "File size limit or storage quota exceeded.";
  if (status === 409) return "Target no longer available.";
  if (status === 400)
    return "Invalid file or unavailable download. Check format and reattach.";
  if (status === 403) return "Upload permission expired or revoked.";
  return "Could not import file. Check the attachment and retry.";
}

// Only status lives in Postgres. Temporary signed URLs stay in the worker
// that accepted the request, never in tool responses or the job table.
export function libraryUploads(db: Database, storage: MediaStorage) {
  const active = new Set<Promise<void>>();
  async function processFiles(
    job: Job,
    input: Pick<Batch, "kind" | "musicalKey" | "padId" | "arrangementId"> & {
      files: ({ download_url: string } | { stream: Readable })[];
    },
  ) {
    const { kind, musicalKey: key, padId, arrangementId } = input;
    const authorize = async () => {
      if (!(await uploadAuthorized(db, job.grantId)))
        throw new RequestError(403, "Upload permission expired.");
    };
    async function persist(tx: Tx | Database = db) {
      const updated = await tx
        .update(jobs)
        .set({ files: job.files, updatedAt: new Date() })
        .where(eq(jobs.id, job.id))
        .returning({ id: jobs.id });
      if (!updated.length) throw new Error("Upload no longer available");
    }
    for (const [i, file] of input.files.entries()) {
      const entry = job.files[i];
      try {
        await authorize();
        entry.state = "downloading";
        await persist();
        if (kind === "albumArt") {
          await uploadAlbumArt(
            db,
            job.grantId,
            arrangementId!,
            file,
            async (tx, bytes) => {
              job.files[i] = { name: entry.name, state: "saved", bytes };
              await persist(tx);
            },
          );
          continue;
        }
        const mime = formats.get(entry.name.split(".").pop()!.toLowerCase())!;
        let checkpoint = Date.now();
        const archive = isZip(entry.name);
        const zipLimit = archive ? await stemZipLimit(db) : 0;
        await saveResources(db, storage, {
          zipLimit,
          ownerId: (padId ?? arrangementId)!,
          pad: !!padId,
          kind,
          key,
          filename: entry.name,
          mime,
          verifyAudio: true,
          stream:
            "stream" in file
              ? file.stream
              : await openFile(
                  file.download_url,
                  archive ? zipLimit : resourceLimit(kind),
                  true,
                ),
          progress(bytes) {
            entry.bytes = bytes;
            if (Date.now() - checkpoint < 2000) return;
            checkpoint = Date.now();
            return persist();
          },
          beforeCommit: authorize,
          async onEntries(names) {
            job.files = names.map((name) => ({
              name,
              state: "queued",
              bytes: 0,
            }));
            await persist();
          },
          extracting(index, bytes) {
            const current = job.files[index];
            if (index > 0) job.files[index - 1].state = "staged";
            const started = current.state === "queued";
            current.state = "extracting";
            current.bytes = bytes;
            if (!started && Date.now() - checkpoint < 2000) return;
            checkpoint = Date.now();
            return persist();
          },
          async saved(tx, rows) {
            const receipts = rows.map((row) => ({
              name: row.name,
              state: "saved" as const,
              resourceId: row.id,
              part: row.part,
              bytes: row.bytes,
            }));
            job.files.splice(i, receipts.length, ...receipts);
            await persist(tx);
          },
        });
      } catch (error) {
        const failed = {
          name: entry.name,
          state: "failed" as const,
          bytes: entry.bytes,
          error: failure(error),
        };
        if (isZip(entry.name)) job.files = [failed];
        else job.files[i] = failed;
        await persist();
      }
    }
  }
  async function enqueue(
    grantId: string,
    input: Omit<Batch, "files"> & {
      files: { file_name?: string; file_id: string }[];
    },
    ticket?: string,
  ) {
    const { files, requestId, kind, musicalKey, arrangementId, padId } = input;
    if (!!padId === !!arrangementId || (padId && kind !== "stem"))
      throw new RequestError(
        400,
        "Choose one arrangement or a pad with kind stem.",
      );
    const target = { kind, musicalKey, arrangementId, padId };
    if (!(await resourceOwner(db, !!padId, (padId ?? arrangementId)!)))
      throw new RequestError(404, "Arrangement or pad not found.");
    const entries = files.map((file) => {
      const name = file.file_name?.trim();
      if (kind === "albumArt") {
        if (
          files.length !== 1 ||
          !name ||
          name.length > 255 ||
          !/^([^\\/\x00-\x1f]+)\.(png|jpe?g|webp)$/i.test(name)
        )
          throw new RequestError(400, "Choose one PNG, JPEG or WebP cover.");
        return { name, state: "queued" as const, bytes: 0 };
      }
      if (name && isZip(name) && (kind !== "stem" || files.length !== 1))
        throw new RequestError(400, "Send one ZIP by itself with kind stem.");
      const mime = name && formats.get(name.split(".").pop()!.toLowerCase());
      if (
        !name ||
        name.length > 255 ||
        /[\\/\x00-\x1f]/.test(name) ||
        !name.includes(".") ||
        !mime ||
        (mime === "application/pdf") !== (kind === "pdf")
      )
        throw new RequestError(
          400,
          "Supply file_name with a matching PDF, WAV, MP3, M4A, MP4, OGG or FLAC extension for each file.",
        );
      return { name, state: "queued" as const, bytes: 0 };
    });
    if (new Set(files.map((f) => f.file_id)).size !== files.length)
      throw new RequestError(400, "Include each file only once.");
    const fingerprint = ticket
      ? "device:" + digest(ticket)
      : digest(
          JSON.stringify([
            target,
            files.map((file, i) => [file.file_id, entries[i].name]),
          ]),
        );
    if (active.size >= 4)
      throw new RequestError(
        429,
        "Uploads busy. Retry shortly with the same requestId.",
      );
    await db
      .delete(jobs)
      .where(lt(jobs.updatedAt, new Date(Date.now() - 86400000)));
    const [job] = await db
      .insert(jobs)
      .values({ grantId, requestId, fingerprint, target, files: entries })
      .onConflictDoNothing()
      .returning();
    if (!job) {
      const [previous] = await db
        .select()
        .from(jobs)
        .where(and(eq(jobs.grantId, grantId), eq(jobs.requestId, requestId)));
      if (previous?.fingerprint !== fingerprint)
        throw new RequestError(
          409,
          "Use a new requestId for a different batch.",
        );
      return { job: previous, created: false };
    }
    return { job, created: true };
  }
  return {
    async prepare(
      grantId: string,
      { filename, ...input }: z.infer<typeof directInput>,
    ) {
      const ticket = random();
      const { job } = await enqueue(
        grantId,
        { ...input, files: [{ file_name: filename, file_id: "device" }] },
        ticket,
      );
      return { batchId: job.id, ticket };
    },
    async receive(id: string, ticket: string, stream: Readable) {
      if (active.size >= 4)
        throw new RequestError(429, "Uploads busy. Retry shortly.");
      // Claim exactly once, even across API replicas. Only the digest is stored.
      const [job] = await db
        .update(jobs)
        .set({ fingerprint: "claimed", updatedAt: new Date() })
        .where(
          and(
            eq(jobs.id, id),
            eq(jobs.fingerprint, "device:" + digest(ticket)),
            gt(jobs.updatedAt, new Date(Date.now() - 5 * 60_000)),
          ),
        )
        .returning();
      if (!job) throw new RequestError(403, "Invalid or expired upload.");
      const target = widgetInput
        .pick({
          arrangementId: true,
          padId: true,
          musicalKey: true,
          kind: true,
        })
        .parse(job.target);
      const work = processFiles(job, {
        ...target,
        files: [{ stream }],
      }).finally(() => active.delete(work));
      active.add(work);
      await work;
      return describe(job);
    },
    async start(grantId: string, input: Batch) {
      const { job, created } = await enqueue(grantId, input);
      if (!created) return describe(job);
      const receipt = describe(job);
      const work = processFiles(job, input)
        .catch(() => {
          /* Database interruption. Stale receipts are reported as interrupted. */
        })
        .finally(() => active.delete(work));
      active.add(work);
      return receipt;
    },
    async drain() {
      await Promise.all(active);
    },
  };
}
