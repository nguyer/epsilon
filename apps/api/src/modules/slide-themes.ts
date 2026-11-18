import type { FastifyInstance, FastifyRequest } from "fastify";
import { slideThemes, type Database } from "@church/database";
import { eq, and, asc } from "drizzle-orm";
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
export async function themeCatalog(db: Database): Promise<ThemeCatalog> {
  return {
    themes: (await db.select().from(slideThemes).orderBy(asc(slideThemes.name)))
      .map(convert)
      .sort((a, b) =>
        a.id === churchDefaultThemeId
          ? -1
          : b.id === churchDefaultThemeId
            ? 1
            : a.name.localeCompare(b.name),
      ),
    defaultThemeId: churchDefaultThemeId,
    revision: 1,
  };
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
      data = input.parse(req.body);
    await validateMedia(db, [data.style.backgroundMedia]);
    try {
      const [theme] = await db
        .insert(slideThemes)
        .values({ ...data, updatedBy: user.name })
        .returning();
      return reply.code(201).send(convert(theme));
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
    if (id === churchDefaultThemeId && data.name !== "Church default")
      throw fail(
        400,
        "The Church default theme keeps its name. Its style can be edited.",
      );
    await validateMedia(db, [data.style.backgroundMedia]);
    try {
      const [theme] = await db
        .update(slideThemes)
        .set({
          name: data.name,
          style: data.style,
          revision: data.revision + 1,
          updatedBy: user.name,
          updatedAt: new Date(),
        })
        .where(
          and(eq(slideThemes.id, id), eq(slideThemes.revision, data.revision)),
        )
        .returning();
      if (!theme)
        throw fail(
          409,
          "This theme changed. Your draft is kept; reload before saving again.",
        );
      return convert(theme);
    } catch (e) {
      if ((e as any).cause?.code === "23505" || (e as any).code === "23505")
        throw fail(409, "A theme with that name already exists.");
      throw e;
    }
  });
}
