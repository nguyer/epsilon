import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Readable } from "node:stream";
import { writeFile } from "node:fs/promises";
import { and, eq, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { fileTransfers as transfers, type Database } from "@church/database";
import { musicalKeyInput } from "@church/music-model";
import { temporaryMediaFile, type MediaStorage } from "../storage.js";
import { enforceStorageQuota } from "../storage-quota.js";
import {
  resourceOwner,
  saveAlbumArt,
  saveResources,
  resourceMimes,
  resourceLimit,
} from "./library.js";
import { isZip, stemZipLimit } from "./stem-archive.js";
import { squarePhotoLimit } from "./profile-photo.js";
import { RequestError } from "./planning.js";
import type { peopleAuth } from "./people.js";

const size = 4 * 1024 * 1024;
const spec = z.object({
  arrangement: z.string().uuid(),
  kind: z.enum(["pdf", "practice", "stem", "art"]),
  key: musicalKeyInput,
  name: z.string().min(1).max(255),
  mime: z.string().max(120),
  bytes: z.number().int().positive().safe(),
});
type Row = typeof transfers.$inferSelect;
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export function transferRoutes(
  app: FastifyInstance,
  db: Database,
  storage: MediaStorage,
  auth: ReturnType<typeof peopleAuth>,
) {
  const route = "/api/songs/transfers/:id";
  type Params = { Params: { id: string } };
  const match = (id: string, user: string) =>
    and(
      eq(transfers.id, z.string().uuid().parse(id)),
      eq(transfers.owner, user),
    );
  const status = (row: Row) => ({ offset: row.received, done: row.done });
  // Keep a small completion receipt even after deleting temporary chunks.
  async function clean(row: Row) {
    for (const key of row.parts) await storage.delete(key);
    if (row.done)
      await db
        .update(transfers)
        .set({ parts: [] })
        .where(eq(transfers.id, row.id));
    else
      await db
        .delete(transfers)
        .where(and(eq(transfers.id, row.id), eq(transfers.cancelled, true)));
  }
  async function expire() {
    const old = lt(transfers.updatedAt, new Date(Date.now() - 2 * 86400000));
    const rows = await db
      .select()
      .from(transfers)
      .where(
        or(
          eq(transfers.cancelled, true),
          and(
            eq(transfers.done, true),
            sql`jsonb_array_length(${transfers.parts}) > 0`,
          ),
          and(eq(transfers.done, false), old),
        ),
      )
      .limit(25);
    for (const row of rows) {
      if (!row.done && !row.cancelled) {
        const [claimed] = await db
          .update(transfers)
          .set({ cancelled: true })
          .where(and(eq(transfers.id, row.id), old, eq(transfers.done, false)))
          .returning();
        if (!claimed) continue;
        await clean(claimed);
      } else await clean(row);
    }
  }
  const timer = setInterval(
    () => void expire().catch((e) => app.log.warn(e)),
    3600000,
  );
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
  });
  app.put<Params>(route, async (req) => {
    const user = await auth.requireApps(req, "songs"),
      where = match(req.params.id, user.id);
    const input = spec.parse(req.body);
    const archive = input.kind === "stem" && isZip(input.name);
    const limit = archive
      ? await stemZipLimit(db)
      : input.kind === "art"
        ? squarePhotoLimit
        : resourceLimit(input.kind);
    if (input.bytes > limit)
      throw new RequestError(413, "File exceeds the upload size limit.");
    if (
      !archive &&
      input.kind !== "art" &&
      !resourceMimes(input.kind).includes(input.mime)
    )
      throw new RequestError(400, "Unsupported file type");
    if (!(await resourceOwner(db, false, input.arrangement)))
      throw new RequestError(404, "Arrangement not found");
    const row = await db.transaction(async (tx) => {
      const [known] = await tx.select().from(transfers).where(where);
      if (known) return known;
      // Bound temporary storage across concurrent uploads, including other replicas.
      await tx.execute(sql`select pg_advisory_xact_lock(824110)`);
      const [reserved] = await tx
        .select({
          bytes:
            sql<number>`coalesce(sum((${transfers.spec}->>'bytes')::bigint),0)`.mapWith(
              Number,
            ),
        })
        .from(transfers)
        .where(and(eq(transfers.done, false), eq(transfers.cancelled, false)));
      await enforceStorageQuota(tx, input.bytes + reserved.bytes);
      await tx
        .insert(transfers)
        .values({ id: req.params.id, owner: user.id, spec: input })
        .onConflictDoNothing();
      return (await tx.select().from(transfers).where(where))[0];
    });
    if (!row || row.cancelled || !isDeepStrictEqual(row.spec, input))
      throw new RequestError(409, "Review changes");
    return status(row);
  });
  app.post<Params & { Querystring: { offset: string } }>(route, async (req) => {
    const user = await auth.requireApps(req, "songs"),
      where = match(req.params.id, user.id);
    const offset = z.coerce
      .number()
      .int()
      .nonnegative()
      .parse(req.query.offset);
    const file = await req.file({
      limits: { files: 1, fields: 0, fileSize: size + 1 },
    });
    if (!file) throw new RequestError(400, "Choose a file");
    const bytes = await file.toBuffer();
    const temp = await temporaryMediaFile(),
      key = randomUUID();
    try {
      await writeFile(temp.path, bytes);
      return await db.transaction(async (tx) => {
        const [row] = await tx
          .select()
          .from(transfers)
          .where(where)
          .for("update");
        if (!row || row.cancelled)
          throw new RequestError(404, "Upload failed.");
        if (row.done || row.received !== offset) return status(row);
        const left = spec.parse(row.spec).bytes - offset;
        if (
          !left ||
          bytes.length !== Math.min(size, left) ||
          file.file.truncated
        )
          throw new RequestError(400, "Upload failed.");
        await storage.putFile(key, temp.path, "application/octet-stream");
        const [next] = await tx
          .update(transfers)
          .set({
            received: offset + bytes.length,
            parts: [...row.parts, key],
            updatedAt: new Date(),
          })
          .where(where)
          .returning()
          .catch(async (error) => {
            await storage.delete(key).catch(() => {});
            throw error;
          });
        return status(next);
      });
    } finally {
      await temp.release();
    }
  });
  app.post<Params>(route + "/finish", async (req) => {
    const user = await auth.requireApps(req, "songs"),
      where = match(req.params.id, user.id);
    const [row] = await db.select().from(transfers).where(where);
    if (!row || row.cancelled) throw new RequestError(404, "Upload failed.");
    if (row.done) return status(row);
    const input = spec.parse(row.spec);
    if (input.bytes !== row.received)
      throw new RequestError(409, "Upload failed.");
    const saved = async (tx: Tx) => {
      const [receipt] = await tx
        .update(transfers)
        .set({ done: true, updatedAt: new Date() })
        .where(
          and(where, eq(transfers.done, false), eq(transfers.cancelled, false)),
        )
        .returning();
      if (!receipt) throw new RequestError(409, "Upload failed.");
    };
    async function* chunks() {
      for (const key of row.parts) yield* await storage.read(key);
    }
    if (input.kind === "art") {
      const buffers: Buffer[] = [];
      for await (const chunk of chunks()) buffers.push(chunk);
      await saveAlbumArt(db, input.arrangement, Buffer.concat(buffers), {
        authorize: async () => {
          await auth.requireApps(req, "songs");
        },
        saved,
      });
    } else {
      const archive = input.kind === "stem" && isZip(input.name);
      await saveResources(db, storage, {
        pad: false,
        ownerId: input.arrangement,
        kind: input.kind,
        key: input.key,
        mime: input.mime,
        filename: input.name,
        zipLimit: archive ? await stemZipLimit(db) : 0,
        stream: Readable.from(chunks()),
        resourceId: archive ? undefined : row.id,
        saved,
      });
    }
    await clean({ ...row, done: true }).catch((e) => app.log.warn(e));
    return { done: true, offset: row.received };
  });
  app.delete<Params>(route, async (req) => {
    const user = await auth.requireApps(req, "songs"),
      where = match(req.params.id, user.id);
    const [row] = await db
      .update(transfers)
      .set({ cancelled: true })
      .where(and(where, eq(transfers.done, false)))
      .returning();
    if (row) await clean(row);
    return { ok: true };
  });
}
