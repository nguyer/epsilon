import type { FastifyInstance } from "fastify";
import {
  type Database,
  slideRecords,
  serviceItems,
  arrangements,
  resources,
  songs,
  slideTimings as table,
} from "@church/database";
import {
  lyricLines,
  reconcileTimings,
  projectionSource,
  sameLyricLayout,
  songRecordKey,
} from "@church/slides-model";
import { musicalKeyInput } from "@church/music-model";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNull, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { RequestError } from "./planning.js";

const params = z.object({
  id: z.string().uuid(),
  key: musicalKeyInput,
  track: z.union([z.string().uuid(), z.literal("multitrack")]),
});
export const timingInput = z
  .object({
    revision: z.number().int().min(0).max(2147483646),
    markers: z
      .array(
        z
          .object({
            ms: z.number().int().min(0).max(86400000),
            line: z.number().int().nonnegative(),
            text: z.string().max(4096),
          })
          .strict(),
      )
      .max(2000)
      .refine((rows) => rows.every((row, i) => !i || row.ms > rows[i - 1].ms)),
  })
  .strict();

const saveInput = z.union([
  timingInput.extend({ independent: z.literal(true).optional() }),
  z
    .object({
      revision: timingInput.shape.revision,
      link: z
        .object({
          trackId: z.string().min(1).max(100),
          musicalKey: musicalKeyInput,
          revision: timingInput.shape.revision,
        })
        .strict(),
    })
    .strict(),
]);

function conflict(): never {
  throw new RequestError(409, "Slide timings changed. Reopen the editor.");
}

// Call within the chart write transaction while holding the arrangement
// lock. Shared copies and their revisions advance together.
export async function reconcileChartTimings(
  tx: Pick<Database, "selectDistinctOn" | "update">,
  arrangementId: string,
  previous: string,
  next: string,
) {
  if (previous === next) return;
  const before = lyricLines(previous).lines,
    after = lyricLines(next).lines;
  if (sameLyricLayout(before, after)) {
    const oldHash = createHash("sha256")
      .update(projectionSource(previous, before))
      .digest("hex");
    const newHash = createHash("sha256")
      .update(projectionSource(next, after))
      .digest("hex");
    const key = songRecordKey(arrangementId);
    // Only carry forward records that still match this exact chart version.
    await tx.update(slideRecords).set({
      data: sql`jsonb_set(${slideRecords.data}, '{sourceHash}', to_jsonb(${newHash}::text))`,
      updatedAt: new Date(),
    }).where(sql`${slideRecords.data}->>'sourceHash' = ${oldHash} and (
      ${slideRecords.key} = ${key} or ${slideRecords.key} like ${key + ":type:%"} or
      ${slideRecords.key} in (select 'audio:' || ${serviceItems.id} from ${serviceItems} where ${serviceItems.arrangementId} = ${arrangementId})
    )`);
  }
  const scope = eq(table.arrangementId, arrangementId);
  const sets = await tx
    .selectDistinctOn([table.setId], {
      id: table.setId,
      markers: table.markers,
    })
    .from(table)
    .where(scope);
  if (!sets.length) return;
  const apply = reconcileTimings(before, after);
  for (const set of sets) {
    const markers = apply(set.markers);
    if (markers.every((marker, i) => marker === set.markers[i])) continue;
    await tx
      .update(table)
      .set({ markers, revision: sql`${table.revision}+1` })
      .where(and(scope, eq(table.setId, set.id)));
  }
}

export function timingRoutes(app: FastifyInstance, db: Database) {
  // The library auth hook gates reads and restricts writes to Songs editors.
  app.route({
    method: ["GET", "PUT"],
    url: "/api/arrangements/:id/slide-timings/:key/:track",
    async handler(req) {
      const { id, key, track } = params.parse(req.params);
      const trackId = track === "multitrack" ? "multitrack:" + key : track;
      const identity = { arrangementId: id, musicalKey: key, trackId };
      const input =
        req.method === "PUT" ? saveInput.parse(req.body) : undefined;
      const list = (req.query as { sets?: string }).sets === "1";
      return db.transaction(async (tx) => {
        // Serialize changes to set membership and edits from different keys.
        const [arrangement] = await tx
          .select({ chart: arrangements.chart })
          .from(arrangements)
          .innerJoin(songs, eq(songs.id, arrangements.songId))
          .where(
            and(
              eq(arrangements.id, id),
              isNull(arrangements.deletedAt),
              isNull(songs.deletedAt),
            ),
          )
          .for(input ? "update" : "share", { of: arrangements });
        if (!arrangement) throw new RequestError(404, "Arrangement not found");
        const files = await tx
          .select({
            id: resources.id,
            kind: resources.kind,
            key: resources.musicalKey,
            name: resources.name,
          })
          .from(resources)
          .where(
            and(
              eq(resources.arrangementId, id),
              isNull(resources.deletedAt),
              inArray(resources.kind, ["stem", "practice"]),
            ),
          );
        const resource = (key: string, track: string) =>
          files.find(
            (f) =>
              f.key === key &&
              (f.kind === "stem" ? "multitrack:" + key : f.id) === track,
          );
        if (!resource(key, trackId))
          throw new RequestError(404, "Track not found");
        const within = eq(table.arrangementId, id);
        const rows = await tx
          .select()
          .from(table)
          .where(within)
          .orderBy(table.musicalKey, table.trackId);
        const current = rows.find(
          (row) => row.musicalKey === key && row.trackId === trackId,
        );
        const revision = current?.revision ?? 0;
        if (!input) {
          const sheet = { revision, markers: current?.markers ?? [] };
          if (!list) return sheet;
          type Member = {
            musicalKey: string;
            trackId: string;
            revision: number;
            name: string | null;
          };
          const sets = new Map<
            string,
            { id: string; members: Member[]; markers: typeof sheet.markers }
          >();
          for (const row of rows) {
            if (row === current) continue;
            const file = resource(row.musicalKey, row.trackId);
            if (!file || (!row.markers.length && row.setId !== current?.setId))
              continue;
            const set = sets.get(row.setId) ?? {
              id: row.setId,
              members: [],
              markers: row.markers,
            };
            set.members.push({
              musicalKey: row.musicalKey,
              trackId: row.trackId,
              revision: row.revision,
              name: file.kind === "stem" ? null : file.name,
            });
            sets.set(row.setId, set);
          }
          return {
            ...sheet,
            shared: current && sets.has(current.setId) ? current.setId : "",
            sets: [...sets.values()],
          };
        }
        if (input.revision !== revision) conflict();
        const linking = "link" in input;
        const source = linking
          ? rows.find(
              (row) =>
                row.trackId === input.link.trackId &&
                row.musicalKey === input.link.musicalKey,
            )
          : undefined;
        if (
          linking &&
          (!source ||
            source.revision !== input.link.revision ||
            source.setId === current?.setId ||
            !source.markers.length ||
            !resource(source.musicalKey, source.trackId))
        )
          conflict();
        const markers = linking ? source!.markers : input.markers;
        const { lines } = lyricLines(arrangement.chart);
        if (markers.some((m) => lines[m.line]?.text !== m.text))
          throw new RequestError(
            409,
            "Lyrics changed. Review the slide timings.",
          );
        const setId =
          source?.setId ??
          (!linking && !input.independent ? current?.setId : undefined) ??
          randomUUID();
        // Materialize the markers per track for offline service snapshots. Any
        // edit updates all members atomically. Joining/leaving also invalidates
        // open editors so they cannot unknowingly change a newly shared mix.
        const touched = current ? [current.setId, setId] : [setId];
        await tx
          .update(table)
          .set({
            revision: sql`${table.revision}+1`,
            ...(!linking && current?.setId === setId ? { markers } : {}),
          })
          .where(and(within, inArray(table.setId, touched)));
        if (!current)
          await tx
            .insert(table)
            .values({ ...identity, revision: 1, markers, setId });
        else if (setId !== current.setId)
          await tx
            .update(table)
            .set({ setId, markers })
            .where(
              and(
                within,
                eq(table.musicalKey, key),
                eq(table.trackId, trackId),
              ),
            );
        return { revision: revision + 1, markers };
      });
    },
  });
}
