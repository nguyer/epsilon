import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  slideThemes,
  slideThemeCatalog,
  slideRecords,
  serviceTypes,
  type Database,
} from "@church/database";
import { eq, and, asc, sql } from "drizzle-orm";
import { z } from "zod";
import {
  churchDefaultThemeId,
  themeAppearanceInput,
  type ThemeCatalog,
  type SlideTheme,
} from "@church/slides-model";
import { validateMedia } from "./media.js";
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
const convert = (theme: typeof slideThemes.$inferSelect): SlideTheme => ({
  ...theme,
  style: themeAppearanceInput.parse(theme.style),
  updatedAt: theme.updatedAt.toISOString(),
});
export async function themeCatalog(
  db: Pick<Database, "transaction">,
): Promise<ThemeCatalog> {
  return db.transaction(
    async (tx) => {
      const [state] = await tx.select().from(slideThemeCatalog);
      return {
        themes: (
          await tx.select().from(slideThemes).orderBy(asc(slideThemes.name))
        )
          .map(convert)
          .sort((a, b) =>
            a.id === churchDefaultThemeId
              ? -1
              : b.id === churchDefaultThemeId
                ? 1
                : a.name.localeCompare(b.name),
          ),
        defaultThemeId: churchDefaultThemeId,
        revision: state.revision,
      };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
export async function saveSlideTheme(
  tx: Pick<Database, "insert" | "update">,
  id: string,
  revision: number,
  data: Pick<SlideTheme, "name" | "style">,
  updatedBy: string,
) {
  if (id === churchDefaultThemeId && data.name !== "Default")
    throw fail(
      400,
      "The Default theme keeps its name. Its style can be edited.",
    );
  await tx
    .update(slideThemeCatalog)
    .set({ revision: sql`${slideThemeCatalog.revision}+1` });
  const [theme] =
    revision === 0
      ? await tx
          .insert(slideThemes)
          .values({ id, ...data, updatedBy })
          .returning()
      : await tx
          .update(slideThemes)
          .set({
            name: data.name,
            style: data.style,
            revision: revision + 1,
            updatedBy,
            updatedAt: new Date(),
          })
          .where(
            and(eq(slideThemes.id, id), eq(slideThemes.revision, revision)),
          )
          .returning();
  if (!theme)
    throw fail(
      409,
      "This theme changed. Your draft is kept; reload before saving again.",
    );
  return convert(theme);
}
export async function registerThemes(
  app: FastifyInstance,
  db: Database,
  operator: (req: FastifyRequest) => Promise<{ name: string }>,
) {
  const input = z
    .object({
      name: z.string().trim().min(1).max(100),
      style: themeAppearanceInput,
    })
    .strict();
  app.get("/api/slides/themes", async (req) => {
    await operator(req);
    return themeCatalog(db);
  });
  app.post("/api/slides/themes", async (req, reply) => {
    const user = await operator(req),
      { id, ...data } = input
        .extend({ id: z.uuidv4().optional() })
        .parse(req.body);
    await validateMedia(db, [
      data.style.backgroundMedia,
      data.style.watermark?.image,
    ]);
    try {
      const theme = await db.transaction((tx) =>
        saveSlideTheme(tx, id ?? randomUUID(), 0, data, user.name),
      );
      return reply.code(201).send(theme);
    } catch (e) {
      if ((e as any).cause?.code === "23505" || (e as any).code === "23505")
        throw fail(409, "A theme with that name already exists.");
      throw e;
    }
  });
  app.put<{ Params: { id: string } }>("/api/slides/themes/:id", async (req) => {
    const user = await operator(req),
      id = z.string().uuid().parse(req.params.id),
      data = input
        .extend({ revision: z.number().int().min(1) })
        .parse(req.body);
    await validateMedia(db, [
      data.style.backgroundMedia,
      data.style.watermark?.image,
    ]);
    try {
      return await db.transaction((tx) =>
        saveSlideTheme(tx, id, data.revision, data, user.name),
      );
    } catch (e) {
      if ((e as any).cause?.code === "23505" || (e as any).code === "23505")
        throw fail(409, "A theme with that name already exists.");
      throw e;
    }
  });
  app.delete<{ Params: { id: string } }>(
    "/api/slides/themes/:id",
    async (req) => {
      const user = await operator(req),
        id = z.string().uuid().parse(req.params.id);
      const { revision } = z
        .object({ revision: z.number().int().min(1) })
        .strict()
        .parse(req.body);
      if (id === churchDefaultThemeId)
        throw fail(400, "The Default theme cannot be deleted.");
      await db.transaction(async (tx) => {
        await tx
          .update(slideThemeCatalog)
          .set({ revision: sql`${slideThemeCatalog.revision}+1` });
        const [theme] = await tx
          .select()
          .from(slideThemes)
          .where(eq(slideThemes.id, id));
        if (!theme) throw fail(404, "This theme has already been deleted.");
        if (theme.revision !== revision)
          throw fail(409, "This theme changed. Review it before deleting.");
        await tx
          .update(serviceTypes)
          .set({
            defaultThemeId: churchDefaultThemeId,
            revision: sql`${serviceTypes.revision}+1`,
          })
          .where(eq(serviceTypes.defaultThemeId, id));
        await tx
          .update(serviceTypes)
          .set({
            slideOutputs: sql`(
              select jsonb_agg(
                case when entry.output->>'themeId' = ${id} then entry.output - 'themeId' else entry.output end
                order by entry.position
              )
              from jsonb_array_elements(${serviceTypes.slideOutputs}) with ordinality as entry(output, position)
            )`,
            revision: sql`${serviceTypes.revision}+1`,
          })
          .where(
            sql`${serviceTypes.slideOutputs} @> ${JSON.stringify([{ themeId: id }])}::jsonb`,
          );
        await tx
          .update(slideRecords)
          .set({
            data: sql`jsonb_set(${slideRecords.data}, '{theme}', (${slideRecords.data}->'theme') || jsonb_build_object('themeId', ${churchDefaultThemeId}::text, 'useServiceTypeDefault', true))`,
            revision: sql`${slideRecords.revision}+1`,
            updatedAt: new Date(),
            updatedBy: user.name,
          })
          .where(sql`${slideRecords.data}->'theme'->>'themeId'=${id}`);
        await tx.delete(slideThemes).where(eq(slideThemes.id, id));
      });
      return { deleted: true };
    },
  );
}
