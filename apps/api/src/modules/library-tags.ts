import type { FastifyInstance } from "fastify";
import {
  arrangements,
  libraryTags,
  songs,
  type Database,
} from "@church/database";
import {
  libraryTagChanges,
  libraryTagName,
  libraryTagTarget,
} from "@church/music-model";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

const input = z
  .object({ target: libraryTagTarget, name: libraryTagName })
  .strict();

export const libraryTagFields = {
  name: libraryTags.name,
  color: libraryTags.color,
};
type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function lockTagNames(tx: Tx, ...names: string[]) {
  for (const name of [...new Set(names)].sort()) {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"epsilon.library-tag:" + name}, 0))`,
    );
  }
}

export function libraryTagRoutes(app: FastifyInstance, db: Database) {
  app.get("/api/songs/tags", async (_req, reply) => {
    const rows = await db
      .selectDistinctOn([libraryTags.normalizedName], libraryTagFields)
      .from(libraryTags)
      .innerJoin(songs, eq(libraryTags.songId, songs.id))
      .leftJoin(arrangements, eq(libraryTags.arrangementId, arrangements.id))
      .where(and(isNull(songs.deletedAt), isNull(arrangements.deletedAt)))
      .orderBy(asc(libraryTags.normalizedName), asc(libraryTags.name));
    return reply.header("Cache-Control", "private, no-store").send(rows);
  });
  app.patch("/api/songs/tags", async (req, reply) => {
    const { name, changes } = z
      .object({ name: libraryTagName, changes: libraryTagChanges })
      .strict()
      .parse(req.body);
    const original = name.toLowerCase();
    const next = changes.name?.toLowerCase() ?? original;
    const result = await db.transaction(async (tx) => {
      await lockTagNames(tx, original, next);
      if (next !== original) {
        const [duplicate] = await tx
          .select({ id: libraryTags.id })
          .from(libraryTags)
          .where(eq(libraryTags.normalizedName, next))
          .limit(1);
        if (duplicate) return { conflict: true } as const;
      }
      const [tag] = await tx
        .update(libraryTags)
        .set({ ...changes, normalizedName: next })
        .where(eq(libraryTags.normalizedName, original))
        .returning(libraryTagFields);
      return { tag } as const;
    });
    if ("conflict" in result)
      return reply
        .code(409)
        .send({ message: "A tag with that name already exists." });
    if (!result.tag) return reply.code(404).send({ message: "Tag not found." });
    return result.tag;
  });
  for (const method of ["POST", "DELETE"] as const) {
    app.route<{ Params: { id: string } }>({
      method,
      url: "/api/songs/:id/tags",
      handler: async (req, reply) => {
        const songId = z.uuid().parse(req.params.id);
        const {
          target: { arrangementId, musicalKey },
          name,
        } = input.parse(req.body);
        const normalizedName = name.toLowerCase();
        const scope = and(
          eq(libraryTags.songId, songId),
          arrangementId
            ? eq(libraryTags.arrangementId, arrangementId)
            : isNull(libraryTags.arrangementId),
          musicalKey
            ? eq(libraryTags.musicalKey, musicalKey)
            : isNull(libraryTags.musicalKey),
        );
        const names = await db.transaction(async (tx) => {
          const [song] = await tx
            .select({ id: songs.id })
            .from(songs)
            .where(and(eq(songs.id, songId), isNull(songs.deletedAt)))
            .for("share");
          if (!song) return null;
          if (arrangementId) {
            const [arrangement] = await tx
              .select({ id: arrangements.id })
              .from(arrangements)
              .where(
                and(
                  eq(arrangements.id, arrangementId),
                  eq(arrangements.songId, songId),
                  isNull(arrangements.deletedAt),
                ),
              )
              .for("share");
            if (!arrangement) return null;
          }
          await lockTagNames(tx, normalizedName);
          if (method === "DELETE") {
            await tx
              .delete(libraryTags)
              .where(
                and(scope, eq(libraryTags.normalizedName, normalizedName)),
              );
          } else {
            const [existing] = await tx
              .select(libraryTagFields)
              .from(libraryTags)
              .where(eq(libraryTags.normalizedName, normalizedName))
              .orderBy(asc(libraryTags.name))
              .limit(1);
            await tx
              .insert(libraryTags)
              .values({
                songId,
                arrangementId,
                musicalKey,
                normalizedName,
                name: existing?.name ?? name,
                color: existing?.color ?? null,
              })
              .onConflictDoNothing();
          }
          return tx
            .select(libraryTagFields)
            .from(libraryTags)
            .where(scope)
            .orderBy(asc(libraryTags.normalizedName));
        });
        return (
          names ??
          reply.code(404).send({
            message: arrangementId ? "Arrangement not found" : "Song not found",
          })
        );
      },
    });
  }
}
