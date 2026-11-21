import type { FastifyInstance } from "fastify";
import {
  chartItemPreferences,
  serviceItems,
  services,
  type Database,
} from "@church/database";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { peopleAuth } from "./people.js";
const id = z.string().uuid();
export async function chartPreferences(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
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
          .object({ capo: z.number().int().min(-12).max(12) })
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
