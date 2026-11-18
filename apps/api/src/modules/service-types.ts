import type { FastifyInstance } from "fastify";
import { serviceTypes, slideThemes, type Database } from "@church/database";
import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { churchDefaultThemeId } from "@church/slides-model";
export async function serviceTypeRoutes(app: FastifyInstance, db: Database) {
  const input = z
    .object({
      name: z.string().trim().min(1).max(100),
      defaultThemeId: z.string().uuid().default(churchDefaultThemeId),
    })
    .strict();
  app.get("/api/service-types", async () => ({
    types: (await db.select().from(serviceTypes)).sort((a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
    ),
    themes: await db
      .select({ id: slideThemes.id, name: slideThemes.name })
      .from(slideThemes)
      .orderBy(slideThemes.name),
  }));
  app.post("/api/service-types", async (req, reply) =>
    reply
      .code(201)
      .send(
        (
          await db
            .insert(serviceTypes)
            .values(input.parse(req.body))
            .returning()
        )[0],
      ),
  );
  app.put<{ Params: { id: string } }>(
    "/api/service-types/:id",
    async (req, reply) => {
      const { revision, ...data } = input
        .extend({ revision: z.number().int().min(1) })
        .parse(req.body);
      const [row] = await db
        .update(serviceTypes)
        .set({ ...data, revision: revision + 1 })
        .where(
          and(
            eq(serviceTypes.id, z.string().uuid().parse(req.params.id)),
            eq(serviceTypes.revision, revision),
          ),
        )
        .returning();
      return (
        row ??
        reply
          .code(409)
          .send({ message: "This service type changed. Reload before saving." })
      );
    },
  );
}
