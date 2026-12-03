import type { FastifyInstance } from "fastify";
import {
  audioUserDefaults,
  audioArrangementPreferences,
  arrangements,
  songs,
  resources,
  type Database,
} from "@church/database";
import { and, eq, isNull, or } from "drizzle-orm";
import { z } from "zod";
import {
  audioPreferenceAppInput,
  partRoutingInput,
  partRoutingPatch,
  arrangementAudioInput,
  arrangementAudioPatch,
} from "@church/music-model";
import type { peopleAuth } from "./people.js";
const uuid = z.string().uuid();
const scopeQuery = z
  .object({ app: audioPreferenceAppInput.default("charts") })
  .strict();
const fail = (statusCode: number, message: string): never => {
  throw Object.assign(new Error(message), { statusCode });
};
export async function audioPreferences(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  async function activeArrangement(id: string) {
    const [row] = await db
      .select({ id: arrangements.id })
      .from(arrangements)
      .innerJoin(songs, eq(songs.id, arrangements.songId))
      .where(
        and(
          eq(arrangements.id, id),
          isNull(arrangements.deletedAt),
          isNull(songs.deletedAt),
        ),
      );
    if (!row) fail(404, "Arrangement not found.");
  }
  app.get("/api/audio-preferences", async (req) => {
    const { app: scope } = scopeQuery.parse(req.query);
    const user = await auth.requireApps(req, scope);
    const [row] = await db
      .select()
      .from(audioUserDefaults)
      .where(
        and(
          eq(audioUserDefaults.userId, user.id),
          eq(audioUserDefaults.app, scope),
        ),
      );
    return { routes: partRoutingInput.parse(row?.routes ?? {}) };
  });
  app.patch("/api/audio-preferences", async (req) => {
    const { app: scope } = scopeQuery.parse(req.query);
    const user = await auth.requireApps(req, scope),
      patch = partRoutingPatch.parse(req.body);
    const condition = and(
      eq(audioUserDefaults.userId, user.id),
      eq(audioUserDefaults.app, scope),
    );
    return db.transaction(async (tx) => {
      await tx
        .insert(audioUserDefaults)
        .values({ userId: user.id, app: scope })
        .onConflictDoNothing();
      const [row] = await tx
        .select()
        .from(audioUserDefaults)
        .where(condition)
        .for("update");
      const routes = partRoutingInput.parse(row.routes);
      if (patch.route === null) delete routes[patch.part];
      else routes[patch.part] = patch.route;
      await tx
        .update(audioUserDefaults)
        .set({ routes, updatedAt: new Date() })
        .where(condition);
      return { routes };
    });
  });
  app.get<{ Params: { id: string } }>(
    "/api/audio-preferences/arrangements/:id",
    async (req) => {
      const { app: scope } = scopeQuery.parse(req.query);
      const user = await auth.requireApps(req, scope),
        id = uuid.parse(req.params.id);
      await activeArrangement(id);
      const [row] = await db
        .select()
        .from(audioArrangementPreferences)
        .where(
          and(
            eq(audioArrangementPreferences.userId, user.id),
            eq(audioArrangementPreferences.arrangementId, id),
            eq(audioArrangementPreferences.app, scope),
          ),
        );
      return arrangementAudioInput.parse(row?.data ?? {});
    },
  );
  app.patch<{ Params: { id: string } }>(
    "/api/audio-preferences/arrangements/:id",
    async (req) => {
      const { app: scope } = scopeQuery.parse(req.query);
      const user = await auth.requireApps(req, scope),
        id = uuid.parse(req.params.id),
        patch = arrangementAudioPatch.parse(req.body);
      await activeArrangement(id);
      if ("resourceId" in patch) {
        const [resource] = await db
          .select({ id: resources.id })
          .from(resources)
          .where(
            and(
              eq(resources.id, patch.resourceId),
              eq(resources.arrangementId, id),
              isNull(resources.deletedAt),
              or(eq(resources.kind, "stem"), eq(resources.kind, "practice")),
            ),
          );
        if (!resource)
          fail(400, "Choose an active resource from this arrangement.");
      }
      return db.transaction(async (tx) => {
        await tx
          .insert(audioArrangementPreferences)
          .values({ userId: user.id, arrangementId: id, app: scope })
          .onConflictDoNothing();
        const condition = and(
          eq(audioArrangementPreferences.userId, user.id),
          eq(audioArrangementPreferences.arrangementId, id),
          eq(audioArrangementPreferences.app, scope),
        );
        const [row] = await tx
          .select()
          .from(audioArrangementPreferences)
          .where(condition)
          .for("update");
        const data = arrangementAudioInput.parse(row.data);
        if ("master" in patch) data.master = patch.master;
        else if ("masterMuted" in patch) data.masterMuted = patch.masterMuted;
        else {
          const { resourceId, route, ...values } = patch;
          const track = { ...data.tracks[resourceId], ...values };
          if (route === null) delete track.route;
          else if (route !== undefined) track.route = route;
          data.tracks[resourceId] = track;
        }
        await tx
          .update(audioArrangementPreferences)
          .set({ data, updatedAt: new Date() })
          .where(condition);
        return data;
      });
    },
  );
}
