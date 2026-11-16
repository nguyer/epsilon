import type { FastifyInstance } from "fastify";
import type { Database } from "@church/database";
import { songs, arrangements, resources } from "@church/database";
import { eq, asc, and, isNull } from "drizzle-orm";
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
export async function library(
  app: FastifyInstance,
  db: Database,
  mediaDir: string,
) {
  app.get("/api/songs", async () =>
    db.select().from(songs).orderBy(asc(songs.title)),
  );
  app.post("/api/songs", async (req, reply) => {
    const [song] = await db
      .insert(songs)
      .values(songInput.parse(req.body))
      .returning();
    return reply.code(201).send(song);
  });
  app.get<{ Params: { id: string } }>("/api/songs/:id", async (req, reply) => {
    const songId = id.parse(req.params.id);
    const [song] = await db.select().from(songs).where(eq(songs.id, songId));
    if (!song) return reply.code(404).send({ message: "Song not found" });
    const rows = await db
      .select()
      .from(arrangements)
      .where(eq(arrangements.songId, songId))
      .orderBy(asc(arrangements.name));
    return {
      ...song,
      arrangements: await Promise.all(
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
      ),
    };
  });
  app.put<{ Params: { id: string } }>("/api/songs/:id", async (req, reply) => {
    const [row] = await db
      .update(songs)
      .set(songInput.parse(req.body))
      .where(eq(songs.id, id.parse(req.params.id)))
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
        .where(eq(songs.id, songId));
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
        .where(eq(arrangements.id, id.parse(req.params.id)))
        .returning();
      return row ?? reply.code(404).send({ message: "Arrangement not found" });
    },
  );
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
      .where(eq(arrangements.id, arrangementId));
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
      const [row] = await db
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
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(resources.id, id.parse(req.params.id)),
            isNull(resources.deletedAt),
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
        .set({ deletedAt: null })
        .where(eq(resources.id, id.parse(req.params.id)))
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
