import type { FastifyInstance } from "fastify";
import type { Database } from "@church/database";
import { songs, arrangements, resources } from "@church/database";
import { eq, asc, and, isNull, isNotNull, sql } from "drizzle-orm";
import {
  songInput,
  arrangementInput,
  resourceKind,
  stemSource,
} from "@church/music-model";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { join } from "node:path";
const id = z.string().uuid();
const songActive = sql`exists(select 1 from ${songs} where ${songs.id}=${arrangements.songId} and ${songs.deletedAt} is null)`;
const parentActive = sql`exists(select 1 from ${arrangements} inner join ${songs} on ${songs.id}=${arrangements.songId} where ${arrangements.id}=${resources.arrangementId} and ${arrangements.deletedAt} is null and ${songs.deletedAt} is null)`;
export async function library(
  app: FastifyInstance,
  db: Database,
  mediaDir: string,
) {
  app.get("/api/songs", async (req) => {
    const { trashed } = z
      .object({ trashed: z.enum(["true", "false"]).default("false") })
      .parse(req.query);
    return db
      .select()
      .from(songs)
      .where(
        trashed === "true"
          ? isNotNull(songs.deletedAt)
          : isNull(songs.deletedAt),
      )
      .orderBy(asc(songs.title));
  });
  for (const restore of [false, true])
    app.route<{ Params: { id: string } }>({
      method: restore ? "POST" : "DELETE",
      url: `/api/songs/:id${restore ? "/restore" : ""}`,
      handler: async (req, reply) => {
        const [song] = await db
          .update(songs)
          .set({ deletedAt: restore ? null : new Date() })
          .where(eq(songs.id, id.parse(req.params.id)))
          .returning({ id: songs.id });
        return song
          ? { ...song, removed: !restore }
          : reply.code(404).send({ message: "Song not found" });
      },
    });
  app.post("/api/songs", async (req, reply) => {
    const data = songInput.parse(req.body);
    const song = await db.transaction(async (tx) => {
      const [song] = await tx.insert(songs).values(data).returning();
      const [arr] = await tx
        .insert(arrangements)
        .values({ songId: song.id, name: "Default", musicalKey: "G" })
        .returning();
      return {
        ...song,
        arrangements: [{ ...arr, resources: [], trashedResources: [] }],
        trashedArrangements: [],
      };
    });
    return reply.code(201).send(song);
  });
  app.get<{ Params: { id: string } }>("/api/songs/:id", async (req, reply) => {
    const songId = id.parse(req.params.id);
    const [song] = await db
      .select()
      .from(songs)
      .where(and(eq(songs.id, songId), isNull(songs.deletedAt)));
    if (!song) return reply.code(404).send({ message: "Song not found" });
    const rows = await db
      .select()
      .from(arrangements)
      .where(eq(arrangements.songId, songId))
      .orderBy(asc(arrangements.name));
    const all = await Promise.all(
      rows.map(async (a) => {
        const files = await db
          .select({
            id: resources.id,
            name: resources.name,
            kind: resources.kind,
            source: resources.source,
            mime: resources.mime,
            bytes: resources.bytes,
            deletedAt: resources.deletedAt,
          })
          .from(resources)
          .where(eq(resources.arrangementId, a.id));
        return {
          ...a,
          resources: files.filter((f) => !f.deletedAt),
          trashedResources: files.filter((f) => f.deletedAt),
        };
      }),
    );
    return {
      ...song,
      arrangements: all.filter((a) => !a.deletedAt),
      trashedArrangements: all.filter((a) => a.deletedAt),
    };
  });
  app.put<{ Params: { id: string } }>("/api/songs/:id", async (req, reply) => {
    const [row] = await db
      .update(songs)
      .set(songInput.parse(req.body))
      .where(
        and(eq(songs.id, id.parse(req.params.id)), isNull(songs.deletedAt)),
      )
      .returning();
    return row ?? reply.code(404).send({ message: "Song not found" });
  });
  app.post<{ Params: { id: string } }>(
    "/api/songs/:id/arrangements",
    async (req, reply) => {
      const songId = id.parse(req.params.id);
      const data = arrangementInput.parse(req.body);
      const [song] = await db
        .select({ id: songs.id })
        .from(songs)
        .where(and(eq(songs.id, songId), isNull(songs.deletedAt)));
      if (!song) return reply.code(404).send({ message: "Song not found" });
      const [row] = await db
        .insert(arrangements)
        .values({ ...data, songId })
        .returning();
      return reply.code(201).send(row);
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/arrangements/:id",
    async (req, reply) => {
      const [row] = await db
        .update(arrangements)
        .set(arrangementInput.parse(req.body))
        .where(
          and(
            eq(arrangements.id, id.parse(req.params.id)),
            isNull(arrangements.deletedAt),
            songActive,
          ),
        )
        .returning();
      return row ?? reply.code(404).send({ message: "Arrangement not found" });
    },
  );
  for (const restore of [false, true]) {
    app.route<{ Params: { id: string } }>({
      method: restore ? "POST" : "DELETE",
      url: `/api/arrangements/:id${restore ? "/restore" : ""}`,
      handler: async (req, reply) => {
        const arrangementId = id.parse(req.params.id);
        const result = await db.transaction(async (tx) => {
          const [arr] = await tx
            .select()
            .from(arrangements)
            .where(and(eq(arrangements.id, arrangementId), songActive))
            .for("update");
          if (!arr) return null;
          if (restore) {
            if (arr.deletedAt) {
              await tx
                .update(arrangements)
                .set({ deletedAt: null })
                .where(eq(arrangements.id, arrangementId));
              await tx
                .update(resources)
                .set({ deletedAt: null, trashedWithArrangement: false })
                .where(
                  and(
                    eq(resources.arrangementId, arrangementId),
                    eq(resources.trashedWithArrangement, true),
                  ),
                );
            }
          } else if (!arr.deletedAt) {
            const now = new Date();
            await tx
              .update(arrangements)
              .set({ deletedAt: now })
              .where(eq(arrangements.id, arrangementId));
            await tx
              .update(resources)
              .set({ deletedAt: now, trashedWithArrangement: true })
              .where(
                and(
                  eq(resources.arrangementId, arrangementId),
                  isNull(resources.deletedAt),
                ),
              );
          }
          return { id: arrangementId, removed: !restore };
        });
        return (
          result ?? reply.code(404).send({ message: "Arrangement not found" })
        );
      },
    });
  }
  app.post<{
    Params: { id: string };
    Querystring: { kind?: string; source?: string };
  }>("/api/arrangements/:id/resources", async (req, reply) => {
    const arrangementId = id.parse(req.params.id);
    const kind = resourceKind.parse(req.query.kind);
    const source = kind === "stem" ? stemSource.parse(req.query.source) : null;
    const [arr] = await db
      .select({ id: arrangements.id })
      .from(arrangements)
      .where(
        and(
          eq(arrangements.id, arrangementId),
          isNull(arrangements.deletedAt),
          songActive,
        ),
      );
    if (!arr) return reply.code(404).send({ message: "Arrangement not found" });
    const file = await req.file();
    if (!file) return reply.code(400).send({ message: "Choose a file" });
    const mime = file.mimetype;
    const allowed =
      kind === "pdf"
        ? ["application/pdf"]
        : [
            "audio/wav",
            "audio/x-wav",
            "audio/mpeg",
            "audio/flac",
            "audio/x-flac",
            "audio/mp4",
            "audio/ogg",
          ];
    if (!allowed.includes(mime))
      return reply.code(400).send({ message: "Unsupported file type" });
    const data = await file.toBuffer();
    if (kind === "pdf" && data.subarray(0, 5).toString() !== "%PDF-")
      return reply.code(400).send({ message: "Invalid PDF" });
    const storageKey = randomUUID();
    await mkdir(mediaDir, { recursive: true });
    const path = join(mediaDir, storageKey);
    await writeFile(path, data, { flag: "wx" });
    try {
      const row = await db.transaction(async (tx) => {
        const [arr] = await tx
          .select({ id: arrangements.id })
          .from(arrangements)
          .where(
            and(
              eq(arrangements.id, arrangementId),
              isNull(arrangements.deletedAt),
              songActive,
            ),
          )
          .for("update");
        if (!arr)
          throw Object.assign(
            new Error("Restore the arrangement before uploading resources."),
            { statusCode: 409 },
          );
        const [row] = await tx
          .insert(resources)
          .values({
            arrangementId,
            kind,
            source,
            name: file.filename.slice(0, 255),
            storageKey,
            mime,
            bytes: data.length,
          })
          .returning({
            id: resources.id,
            name: resources.name,
            kind: resources.kind,
          });
        return row;
      });
      return reply.code(201).send(row);
    } catch (e) {
      await unlink(path);
      throw e;
    }
  });
  app.patch<{ Params: { id: string } }>(
    "/api/resources/:id",
    async (req, reply) => {
      const data = z
        .object({ name: z.string().trim().min(1).max(255) })
        .parse(req.body);
      const [row] = await db
        .update(resources)
        .set(data)
        .where(
          and(
            eq(resources.id, id.parse(req.params.id)),
            isNull(resources.deletedAt),
            parentActive,
          ),
        )
        .returning({ id: resources.id, name: resources.name });
      return row ?? reply.code(404).send({ message: "Resource not found" });
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/api/resources/:id",
    async (req, reply) => {
      const [row] = await db
        .update(resources)
        .set({ deletedAt: new Date(), trashedWithArrangement: false })
        .where(
          and(
            eq(resources.id, id.parse(req.params.id)),
            isNull(resources.deletedAt),
            parentActive,
          ),
        )
        .returning({ id: resources.id });
      return row
        ? { removed: true }
        : reply.code(404).send({ message: "Resource not found" });
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/resources/:id/restore",
    async (req, reply) => {
      const [row] = await db
        .update(resources)
        .set({ deletedAt: null, trashedWithArrangement: false })
        .where(and(eq(resources.id, id.parse(req.params.id)), parentActive))
        .returning({ id: resources.id });
      return row ?? reply.code(404).send({ message: "Resource not found" });
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/resources/:id",
    async (req, reply) => {
      const [row] = await db
        .select()
        .from(resources)
        .where(
          and(
            eq(resources.id, id.parse(req.params.id)),
            isNull(resources.deletedAt),
            parentActive,
          ),
        );
      if (!row) return reply.code(404).send({ message: "Resource not found" });
      return reply
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header(
          "Content-Disposition",
          `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
        )
        .type(row.mime)
        .send(createReadStream(join(mediaDir, row.storageKey)));
    },
  );
}
