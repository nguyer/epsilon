import type { FastifyInstance } from "fastify";
import {
  chartItemPreferences,
  slideOperators,
  chartArrangementPreferences,
  songs,
  chartAnnotations,
  arrangements,
  resources,
  serviceItems,
  services,
  type Database,
} from "@church/database";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  chartAnnotationDocument,
  chartAnnotationPatch,
  chartArrangementChoicePatch,
  chartDisplayPreferencePatch,
  keyedMultitrack,
} from "@church/music-model";
import { z } from "zod";
import type { peopleAuth } from "./people.js";
const id = z.string().uuid();
export async function chartPreferences(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  const displayPath = "/api/chart-preferences/display";
  const display = {
    showAlbumArt: slideOperators.chartsShowAlbumArt,
    accentColor: slideOperators.chartsAccentColor,
    chordsUseAccentColor: slideOperators.chartsChordsUseAccentColor,
  };
  app.get(displayPath, async (req, reply) => {
    const user = await auth.requireApps(req, "charts");
    const [preferences] = await db
      .select(display)
      .from(slideOperators)
      .where(eq(slideOperators.id, user.id));
    return reply.header("Cache-Control", "private, no-store").send(preferences);
  });
  app.patch(displayPath, async (req) => {
    const user = await auth.requireApps(req, "charts");
    const { showAlbumArt, accentColor, chordsUseAccentColor } =
      chartDisplayPreferencePatch.parse(req.body);
    const [preferences] = await db
      .update(slideOperators)
      .set({
        chartsShowAlbumArt: showAlbumArt,
        chartsAccentColor: accentColor?.toLowerCase() ?? accentColor,
        chartsChordsUseAccentColor: chordsUseAccentColor,
      })
      .where(eq(slideOperators.id, user.id))
      .returning(display);
    return preferences;
  });

  const arrangementPath = "/api/chart-preferences/arrangements";
  app.get(arrangementPath, async (req, reply) => {
    const user = await auth.requireApps(req, "charts");
    const rows = await db
      .select({
        arrangementId: chartArrangementPreferences.arrangementId,
        document: chartArrangementPreferences.document,
        track: chartArrangementPreferences.track,
      })
      .from(chartArrangementPreferences)
      .where(eq(chartArrangementPreferences.userId, user.id));
    return reply
      .header("Cache-Control", "private, no-store")
      .send(
        Object.fromEntries(
          rows.map(({ arrangementId, document, track }) => [
            arrangementId,
            { document: document ?? undefined, track: track ?? undefined },
          ]),
        ),
      );
  });
  app.patch<{ Params: { arrangementId: string } }>(
    arrangementPath + "/:arrangementId",
    async (req, reply) => {
      const user = await auth.requireApps(req, "charts");
      const arrangementId = id.parse(req.params.arrangementId);
      const patch = chartArrangementChoicePatch.parse(req.body);
      const [arrangement] = await db
        .select({ chart: arrangements.chart })
        .from(arrangements)
        .innerJoin(songs, eq(songs.id, arrangements.songId))
        .where(
          and(
            eq(arrangements.id, arrangementId),
            isNull(arrangements.deletedAt),
            isNull(songs.deletedAt),
          ),
        );
      if (!arrangement)
        return reply
          .code(404)
          .send({ message: "Arrangement or chart not found." });
      const selected = await db
        .select({
          id: resources.id,
          kind: resources.kind,
          musicalKey: resources.musicalKey,
        })
        .from(resources)
        .where(
          and(
            eq(resources.arrangementId, arrangementId),
            isNull(resources.deletedAt),
          ),
        );
      const { document, track } = patch;
      const multitrack = keyedMultitrack.safeParse(track);
      const validTrack = selected.some((file) =>
        multitrack.success
          ? file.kind === "stem" &&
            "multitrack:" + file.musicalKey === multitrack.data
          : track === "multitrack"
            ? file.kind === "stem"
            : file.kind === "practice" && file.id === track,
      );
      if (
        (document === "chart" && !arrangement.chart.trim()) ||
        (document &&
          document !== "chart" &&
          !selected.some(
            (file) => file.kind === "pdf" && file.id === document,
          )) ||
        (track && !validTrack)
      )
        return reply.code(404).send({
          message: "The selected chart or track is no longer available.",
        });
      await db
        .insert(chartArrangementPreferences)
        .values({ userId: user.id, arrangementId, ...patch })
        .onConflictDoUpdate({
          target: [
            chartArrangementPreferences.userId,
            chartArrangementPreferences.arrangementId,
          ],
          set: patch,
        });
      return patch;
    },
  );

  const annotationPath =
    "/api/chart-preferences/annotations/:arrangementId/:document";
  const annotationParams = z.object({
    arrangementId: id,
    document: chartAnnotationDocument,
  });
  function annotationScope(
    userId: string,
    arrangementId: string,
    document: string,
  ) {
    return and(
      eq(chartAnnotations.userId, userId),
      eq(chartAnnotations.arrangementId, arrangementId),
      eq(chartAnnotations.document, document),
    );
  }
  app.get(annotationPath, async (req) => {
    const user = await auth.requireApps(req, "charts");
    const { arrangementId, document } = annotationParams.parse(req.params);
    const rows = await db
      .select({ data: chartAnnotations.data })
      .from(chartAnnotations)
      .where(annotationScope(user.id, arrangementId, document))
      .orderBy(asc(chartAnnotations.createdAt), asc(chartAnnotations.id));
    return rows.map(({ data }) => data);
  });
  app.patch(annotationPath, async (req, reply) => {
    const user = await auth.requireApps(req, "charts");
    const { arrangementId, document } = annotationParams.parse(req.params);
    const { put, remove } = chartAnnotationPatch.parse(req.body);
    const pdf = document.startsWith("pdf:");
    if (put.some(({ anchor }) => (anchor.kind === "pdf") !== pdf))
      return reply
        .code(400)
        .send({ message: "Annotation does not match this chart." });
    const exists = pdf
      ? await db
          .select({ id: resources.id })
          .from(resources)
          .where(
            and(
              eq(resources.id, document.slice(4)),
              eq(resources.arrangementId, arrangementId),
              eq(resources.kind, "pdf"),
            ),
          )
      : await db
          .select({ id: arrangements.id })
          .from(arrangements)
          .where(eq(arrangements.id, arrangementId));
    if (!exists.length)
      return reply
        .code(404)
        .send({ message: "Arrangement or chart not found." });
    await db.transaction(async (tx) => {
      if (remove.length)
        await tx
          .delete(chartAnnotations)
          .where(
            and(
              annotationScope(user.id, arrangementId, document),
              inArray(chartAnnotations.id, remove),
            ),
          );
      for (const data of put)
        await tx
          .insert(chartAnnotations)
          .values({
            id: data.id,
            userId: user.id,
            arrangementId,
            document,
            data,
          })
          .onConflictDoUpdate({
            target: [
              chartAnnotations.userId,
              chartAnnotations.arrangementId,
              chartAnnotations.document,
              chartAnnotations.id,
            ],
            set: { data },
          });
    });
    return { saved: true };
  });
  app.get<{ Params: { serviceId: string } }>(
    "/api/chart-preferences/services/:serviceId",
    async (req, reply) => {
      const user = await auth.requireApps(req, "charts"),
        serviceId = id.parse(req.params.serviceId);
      const [service] = await db
        .select({ id: services.id })
        .from(services)
        .where(eq(services.id, serviceId));
      if (!service)
        return reply.code(404).send({ message: "Service not found." });
      const rows = await db
        .select({ itemId: serviceItems.id, capo: chartItemPreferences.capo })
        .from(chartItemPreferences)
        .innerJoin(
          serviceItems,
          eq(serviceItems.id, chartItemPreferences.itemId),
        )
        .where(
          and(
            eq(serviceItems.serviceId, serviceId),
            eq(chartItemPreferences.userId, user.id),
          ),
        );
      return Object.fromEntries(rows.map((r) => [r.itemId, r.capo]));
    },
  );
  app.patch<{ Params: { serviceId: string; itemId: string } }>(
    "/api/chart-preferences/services/:serviceId/items/:itemId",
    async (req, reply) => {
      const user = await auth.requireApps(req, "charts"),
        serviceId = id.parse(req.params.serviceId),
        itemId = id.parse(req.params.itemId),
        { capo } = z
          .object({ capo: z.number().int().min(0).max(12) })
          .strict()
          .parse(req.body);
      const [item] = await db
        .select({ id: serviceItems.id })
        .from(serviceItems)
        .where(
          and(
            eq(serviceItems.serviceId, serviceId),
            eq(serviceItems.id, itemId),
            eq(serviceItems.kind, "song"),
          ),
        );
      if (!item)
        return reply
          .code(404)
          .send({ message: "Song is not in this service." });
      await db
        .insert(chartItemPreferences)
        .values({ userId: user.id, itemId, capo })
        .onConflictDoUpdate({
          target: [chartItemPreferences.userId, chartItemPreferences.itemId],
          set: { capo },
        });
      return { capo };
    },
  );
}
