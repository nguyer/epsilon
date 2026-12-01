import type { FastifyInstance } from "fastify";
import {
  arrangements,
  libraryTags,
  songs,
  type Database,
} from "@church/database";
import { libraryTagName, libraryTagTarget } from "@church/music-model";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

const input = z
  .object({ target: libraryTagTarget, name: libraryTagName })
  .strict();

export function libraryTagRoutes(app: FastifyInstance, db: Database) {
  app.get("/api/songs/tags", async (_req, reply) => {
    const rows = await db
      .selectDistinctOn([libraryTags.normalizedName], {
        name: libraryTags.name,
      })
      .from(libraryTags)
      .innerJoin(songs, eq(libraryTags.songId, songs.id))
      .leftJoin(arrangements, eq(libraryTags.arrangementId, arrangements.id))
      .where(and(isNull(songs.deletedAt), isNull(arrangements.deletedAt)))
      .orderBy(asc(libraryTags.normalizedName), asc(libraryTags.name));
    return reply
      .header("Cache-Control", "private, no-store")
      .send(rows.map(({ name }) => name));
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
          if (method === "DELETE") {
            await tx
              .delete(libraryTags)
              .where(
                and(scope, eq(libraryTags.normalizedName, normalizedName)),
              );
          } else {
            // Serialize new spellings of the same name across scopes.
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtextextended(${"epsilon.library-tag:" + normalizedName}, 0))`,
            );
            const [existing] = await tx
              .select({ name: libraryTags.name })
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
              })
              .onConflictDoNothing();
          }
          const rows = await tx
            .select({ name: libraryTags.name })
            .from(libraryTags)
            .where(scope)
            .orderBy(asc(libraryTags.normalizedName));
          return rows.map(({ name }) => name);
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
