import type { FastifyInstance } from "fastify";
import {
  serviceTypes,
  slideThemes,
  slideThemeCatalog,
  type Database,
} from "@church/database";
import { eq, and, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { churchDefaultThemeId, outputsInput } from "@church/slides-model";
import type { peopleAuth } from "./people.js";

export async function serviceTypeRoutes(
  app: FastifyInstance,
  db: Database,
  auth: ReturnType<typeof peopleAuth>,
) {
  const name = z.string().trim().min(1).max(100);
  const input = z
    .object({
      name,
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
  const createInput = z.union([
    input.extend({ id: z.uuidv4().optional() }),
    z
      .object({
        id: z.uuidv4().optional(),
        themeId: z.uuidv4().optional(),
        name,
        createTheme: z.literal(true),
      })
      .strict(),
  ]);
  app.post("/api/service-types", async (req, reply) => {
    const data = createInput.parse(req.body);
    if (!("createTheme" in data)) {
      const [type] = await db.insert(serviceTypes).values(data).returning();
      return reply.code(201).send(type);
    }
    const user = await auth.operator(req);
    const type = await db.transaction(async (tx) => {
      await tx
        .update(slideThemeCatalog)
        .set({ revision: sql`${slideThemeCatalog.revision}+1` });
      const [base] = await tx
        .select({ style: slideThemes.style })
        .from(slideThemes)
        .where(eq(slideThemes.id, churchDefaultThemeId));
      if (!base)
        throw Object.assign(new Error("The Default theme is unavailable."), {
          statusCode: 409,
        });
      const [theme] = await tx
        .insert(slideThemes)
        .values({
          id: data.themeId,
          name: data.name,
          style: base.style,
          updatedBy: user.name,
        })
        .onConflictDoNothing()
        .returning({ id: slideThemes.id });
      if (!theme)
        throw Object.assign(
          new Error("A theme with that name already exists."),
          { statusCode: 409 },
        );
      const [created] = await tx
        .insert(serviceTypes)
        .values({ id: data.id, name: data.name, defaultThemeId: theme.id })
        .returning();
      return created;
    });
    return reply.code(201).send(type);
  });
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
  app.put<{ Params: { id: string } }>(
    "/api/service-types/:id/slide-outputs",
    async (req, reply) => {
      const id = z.uuid().parse(req.params.id);
      const { revision, outputs } = z
        .object({ revision: z.number().int().min(1), outputs: outputsInput })
        .strict()
        .parse(req.body);
      const themeIds = [
        ...new Set(
          outputs.flatMap((output) =>
            output.kind === "audience" && output.themeId
              ? [output.themeId]
              : [],
          ),
        ),
      ];
      const row = await db.transaction(async (tx) => {
        if (themeIds.length) {
          // Serialize reference changes with theme deletion.
          await tx
            .select({ id: slideThemeCatalog.id })
            .from(slideThemeCatalog)
            .for("share");
          const themes = await tx
            .select({ id: slideThemes.id })
            .from(slideThemes)
            .where(inArray(slideThemes.id, themeIds));
          if (themes.length !== themeIds.length)
            throw Object.assign(
              new Error("This theme is no longer available."),
              { statusCode: 400 },
            );
        }
        const [saved] = await tx
          .update(serviceTypes)
          .set({ slideOutputs: outputs, revision: revision + 1 })
          .where(
            and(eq(serviceTypes.id, id), eq(serviceTypes.revision, revision)),
          )
          .returning();
        return saved;
      });
      return (
        row ??
        reply.code(409).send({
          message: "This service type changed. Reload before saving.",
        })
      );
    },
  );
}
