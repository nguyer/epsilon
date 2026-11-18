import { registerThemes, themeCatalog } from "./slide-themes.js";
import {
  addServiceItem,
  removeServiceItem,
  reorderServiceItems,
} from "./planning.js";
import {
  itemMutationInput,
  orderInput,
  revisionInput,
} from "@church/planning-model";
import { mediaLibrary, validateMedia } from "./media.js";
import { slidesRealtime } from "./slides-realtime.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Database } from "@church/database";
import {
  services,
  serviceItems,
  songs,
  arrangements,
  slideOperators,
  slideSessions,
  slideRecords,
} from "@church/database";
import { eq, and, gt, inArray, asc, desc, isNull } from "drizzle-orm";
import { z } from "zod";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  churchDefaultThemeId,
  themeBindingInput,
  resolveThemeStyle,
  type ThemeBinding,
  type ThemeAppearance,
  confidenceForSlide,
  nextConfidenceLine,
  audienceOutput,
  styleInput,
  customInput,
  defaultStyle,
  lyricLines,
  lyricSlides,
  type Room,
  type RecordState,
  type OutputState,
  type SlideStyle,
} from "@church/slides-model";
const derive = promisify(scrypt);
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const credentials = z
  .object({
    name: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_-]{3,40}$/),
    password: z.string().min(10).max(200),
  })
  .strict();
const uuid = z.string().uuid();
class ErrorResponse extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
const blank: OutputState = {
  itemId: null,
  slideId: null,
  text: "",
  style: defaultStyle,
  blank: true,
};
type Stored = typeof slideRecords.$inferSelect;
const record = (key: string, row?: Stored): RecordState =>
  row
    ? { ...row, updatedAt: row.updatedAt.toISOString() }
    : { key, revision: 0, data: null, updatedBy: "", updatedAt: "" };
export async function slides(
  app: FastifyInstance,
  db: Database,
  mediaDir: string,
) {
  const attempts = new Map<string, { count: number; until: number }>();
  async function authenticate(token: string | undefined) {
    if (!token)
      throw new ErrorResponse(401, "Sign in to the slides controller.");
    const [row] = await db
      .select({
        id: slideOperators.id,
        name: slideOperators.name,
        expiresAt: slideSessions.expiresAt,
      })
      .from(slideSessions)
      .innerJoin(
        slideOperators,
        eq(slideOperators.id, slideSessions.operatorId),
      )
      .where(
        and(
          eq(slideSessions.tokenHash, hash(token)),
          gt(slideSessions.expiresAt, new Date()),
        ),
      );
    if (!row)
      throw new ErrorResponse(
        401,
        "Your slides session expired. Sign in again.",
      );
    return row;
  }
  const operator = (req: FastifyRequest) =>
    authenticate(req.headers.authorization?.replace(/^Bearer /, ""));
  await mediaLibrary(app, db, mediaDir, operator);
  await registerThemes(app, db, operator);
  for (const action of ["register", "login"] as const)
    app.post(`/api/slides/auth/${action}`, async (req, reply) => {
      const key = req.ip;
      const now = Date.now();
      for (const [id, a] of attempts) if (a.until < now) attempts.delete(id);
      const attempt = attempts.get(key) ?? { count: 0, until: now + 60000 };
      attempts.set(key, attempt);
      if (++attempt.count > 15)
        throw new ErrorResponse(
          429,
          "Please wait a minute before trying again.",
        );
      const data = credentials.parse(req.body);
      let [user] = await db
        .select()
        .from(slideOperators)
        .where(eq(slideOperators.name, data.name));
      if (action === "register") {
        if (user)
          throw new ErrorResponse(409, "That operator name is already in use.");
        const salt = randomBytes(16).toString("hex"),
          digest = (await derive(data.password, salt, 64)) as Buffer;
        const result = await db
          .insert(slideOperators)
          .values({
            name: data.name,
            passwordHash: salt + ":" + digest.toString("hex"),
          })
          .onConflictDoNothing()
          .returning();
        if (!result.length)
          throw new ErrorResponse(409, "That operator name is already in use.");
        user = result[0];
      } else {
        const [salt, digest] = (
          user?.passwordHash ??
          "00000000000000000000000000000000:" + "0".repeat(128)
        ).split(":");
        const calculated = (await derive(data.password, salt, 64)) as Buffer;
        if (!user || !timingSafeEqual(calculated, Buffer.from(digest, "hex")))
          throw new ErrorResponse(
            401,
            "Operator name or password is incorrect.",
          );
      }
      const token = randomBytes(32).toString("hex");
      await db.insert(slideSessions).values({
        tokenHash: hash(token),
        operatorId: user.id,
        expiresAt: new Date(now + 8 * 3600000),
      });
      return reply
        .code(action === "register" ? 201 : 200)
        .send({ token, name: user.name });
    });
  app.get("/api/slides/auth/me", async (req) => operator(req));
  app.post("/api/slides/auth/logout", async (req) => {
    await operator(req);
    await db
      .delete(slideSessions)
      .where(
        eq(slideSessions.tokenHash, hash(req.headers.authorization!.slice(7))),
      );
    hub.revoke(hash(req.headers.authorization!.slice(7)));
    return { ok: true };
  });
  async function room(serviceId: string): Promise<Room> {
    const [service] = await db
      .select()
      .from(services)
      .where(eq(services.id, serviceId));
    if (!service) throw new ErrorResponse(404, "Service not found.");
    const rows = await db
      .select({
        item: serviceItems,
        chart: arrangements.chart,
        songTitle: songs.title,
      })
      .from(serviceItems)
      .leftJoin(arrangements, eq(serviceItems.arrangementId, arrangements.id))
      .leftJoin(songs, eq(arrangements.songId, songs.id))
      .where(eq(serviceItems.serviceId, serviceId))
      .orderBy(asc(serviceItems.position));
    const keys = [
      `live:${serviceId}`,
      ...rows.map((r) =>
        r.item.arrangementId
          ? `song:${r.item.arrangementId}`
          : `item:${r.item.id}`,
      ),
    ];
    const records = await db
      .select()
      .from(slideRecords)
      .where(inArray(slideRecords.key, keys));
    const catalog = await themeCatalog(db);
    const items = rows.map(({ item, chart, songTitle }) => {
      const key = item.arrangementId
          ? `song:${item.arrangementId}`
          : `item:${item.id}`,
        saved = record(
          key,
          records.find((r) => r.key === key),
        );
      const sourceHash = hash(chart ?? "");
      const parsed = lyricLines(chart ?? "");
      const config = saved.data as {
        theme?: ThemeBinding;
        sourceHash?: string;
        style?: SlideStyle;
      } | null;
      const custom = customInput.safeParse(
        saved.data ?? { slides: [], style: defaultStyle },
      );
      const binding =
        config?.theme ??
        (!saved.data
          ? { themeId: churchDefaultThemeId, overrides: {} }
          : undefined);
      const theme = binding
        ? catalog.themes.find(
            (theme) => theme.id === (binding.themeId ?? churchDefaultThemeId),
          )
        : undefined;
      if (binding && !theme)
        throw new ErrorResponse(409, "The linked slide theme is unavailable.");
      let style =
        binding && theme
          ? resolveThemeStyle(
              styleInput.parse(config?.style ?? {}),
              binding,
              theme.style,
            )
          : styleInput.parse(config?.style ?? {});
      const changed =
        item.kind === "song" &&
        !!config?.sourceHash &&
        config.sourceHash !== sourceHash;
      if (changed) style = { ...style, breaks: [] };
      return {
        id: item.id,
        title: item.title || songTitle || "Service item",
        kind: item.kind,
        arrangementId: item.arrangementId,
        sourceHash,
        theme: binding,
        themeBase: theme?.style,
        themeStamp: theme
          ? hash(JSON.stringify([theme.id, theme.revision, 0]))
          : undefined,
        record: saved,
        style,
        lines: item.kind === "song" ? parsed.lines : [],
        warnings:
          item.kind === "song"
            ? [
                ...parsed.warnings,
                ...(changed
                  ? [
                      "The library chart changed. Saved custom breaks are suspended; review and save formatting again.",
                    ]
                  : []),
              ]
            : [],
        slides:
          item.kind === "song"
            ? lyricSlides(parsed.lines, style)
            : custom.success
              ? custom.data.slides.map((s) => ({
                  ...s,
                  section: "",
                }))
              : [],
      };
    });
    const live = record(
      `live:${serviceId}`,
      records.find((r) => r.key === `live:${serviceId}`),
    );
    const old = live.data as OutputState | null;
    if (old?.confidence)
      live.data = {
        ...old,
        confidence: {
          ...old.confidence,
          nextLine: nextConfidenceLine(items, old.itemId, old.slideId),
        },
      };
    if (old && !old.confidence && old.itemId && old.slideId) {
      const item = items.find((i) => i.id === old.itemId),
        slide = item?.slides.find((s) => s.id === old.slideId);
      if (slide?.text === old.text)
        live.data = {
          ...old,
          confidence: {
            ...confidenceForSlide(items, old.itemId, old.slideId, old),
            itemStartedAt: null,
          },
        };
    }
    return {
      service: {
        id: service.id,
        title: service.title,
        revision: service.revision,
        archivedAt: service.archivedAt?.toISOString() ?? null,
      },
      items,
      live,
      peers: hub.peers(serviceId),
    };
  }
  async function output(serviceId: string) {
    const current = await room(serviceId);
    return {
      revision: current.live.revision,
      output: (current.live.data as OutputState | null) ?? blank,
    };
  }
  const hub = slidesRealtime(app, {
    authenticate,
    themes: () => themeCatalog(db),
    room,
    output,
    catalog: async () => {
      const rows = await db
        .select()
        .from(services)
        .where(isNull(services.archivedAt))
        .orderBy(desc(services.serviceDate), asc(services.title));
      return rows.map((row) => ({
        ...row,
        updatedAt: row.updatedAt.toISOString(),
        archivedAt: row.archivedAt?.toISOString() ?? null,
      }));
    },
  });
  // All changes made through this API invalidate connected controller snapshots.
  // Live commands use a direct fast path to live views below.
  app.addHook("onResponse", async (req, reply) => {
    const path = req.url.split("?")[0];
    if (
      reply.statusCode < 300 &&
      !["GET", "HEAD"].includes(req.method) &&
      !path.startsWith("/api/slides/auth/") &&
      !/^\/api\/slides\/services\/[^/]+\/live$/.test(path)
    )
      hub.changed();
  });
  async function save(
    key: string,
    revision: number,
    data: unknown,
    name: string,
  ) {
    return db.transaction(async (tx) => {
      if (revision === 0) {
        const rows = await tx
          .insert(slideRecords)
          .values({ key, data, updatedBy: name })
          .onConflictDoNothing()
          .returning();
        if (rows.length) return record(key, rows[0]);
      } else {
        const rows = await tx
          .update(slideRecords)
          .set({
            data,
            revision: revision + 1,
            updatedBy: name,
            updatedAt: new Date(),
          })
          .where(
            and(eq(slideRecords.key, key), eq(slideRecords.revision, revision)),
          )
          .returning();
        if (rows.length) return record(key, rows[0]);
      }
      throw new ErrorResponse(
        409,
        "Someone else saved changes here. Your draft is kept. Reload this editor before saving again.",
      );
    });
  }
  app.get<{ Params: { id: string } }>(
    "/api/slides/services/:id",
    async (req) => {
      await operator(req);
      return room(uuid.parse(req.params.id));
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/slides/services/:id/plan-items",
    async (req, reply) => {
      await operator(req);
      const id = uuid.parse(req.params.id),
        data = itemMutationInput.parse(req.body);
      await addServiceItem(db, id, data.revision, data.item);
      return reply.code(201).send(await room(id));
    },
  );
  app.delete<{ Params: { id: string; itemId: string } }>(
    "/api/slides/services/:id/plan-items/:itemId",
    async (req) => {
      await operator(req);
      const id = uuid.parse(req.params.id),
        itemId = uuid.parse(req.params.itemId);
      const { revision } = z
        .object({ revision: revisionInput })
        .strict()
        .parse(req.body);
      await removeServiceItem(db, id, revision, itemId);
      return room(id);
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/slides/services/:id/plan-order",
    async (req) => {
      await operator(req);
      const id = uuid.parse(req.params.id),
        data = orderInput.parse(req.body);
      await reorderServiceItems(db, id, data.revision, data.itemIds);
      return room(id);
    },
  );
  app.put<{ Params: { id: string; itemId: string } }>(
    "/api/slides/services/:id/items/:itemId",
    async (req) => {
      const user = await operator(req),
        current = await room(uuid.parse(req.params.id)),
        item = current.items.find(
          (i) => i.id === uuid.parse(req.params.itemId),
        );
      if (!item) throw new ErrorResponse(404, "Service item no longer exists.");
      if (current.service.archivedAt)
        throw new ErrorResponse(
          409,
          "Restore the service before editing slides.",
        );
      const input = z
        .object({
          revision: z.number().int().min(0),
          sourceHash: z.string(),
          data: z.unknown(),
        })
        .strict()
        .parse(req.body);
      let data: unknown;
      if (item.kind === "song") {
        if (input.sourceHash !== item.sourceHash)
          throw new ErrorResponse(
            409,
            "The library chart changed. Reload this editor to review the new lyrics.",
          );
        const linked = z
          .object({ style: styleInput, theme: themeBindingInput })
          .strict()
          .safeParse(input.data);
        const style = linked.success
          ? linked.data.style
          : styleInput.parse(input.data);
        if (style.breaks.some((n) => n >= item.lines.length))
          throw new ErrorResponse(400, "A custom break is outside this song.");
        data = {
          sourceHash: item.sourceHash,
          style,
          ...(linked.success ? { theme: linked.data.theme } : {}),
        };
      } else data = customInput.parse(input.data);
      const link = (data as { theme?: ThemeBinding }).theme;
      if (link) {
        const catalog = await themeCatalog(db);
        const theme = catalog.themes.find(
          (theme) => theme.id === (link.themeId ?? churchDefaultThemeId),
        );
        if (!theme)
          throw new ErrorResponse(400, "Choose an available slide theme.");
      }
      const mediaData = data as {
        style?: SlideStyle;
        slides?: { media?: import("@church/slides-model").MediaReference }[];
      };
      await validateMedia(db, [
        mediaData.style?.backgroundMedia,
        ...(link?.overrides.backgroundMedia
          ? [link.overrides.backgroundMedia]
          : []),
        ...(mediaData.slides?.map((s) => s.media) ?? []),
      ]);
      return save(item.record.key, input.revision, data, user.name);
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/slides/services/:id/live",
    async (req) => {
      const user = await operator(req),
        current = await room(uuid.parse(req.params.id));
      const input = z
        .object({
          revision: z.number().int().min(0),
          blank: z.boolean().optional(),
          itemId: uuid.optional(),
          slideId: z.string().max(100).optional(),
          itemRevision: z.number().int().optional(),
          sourceHash: z.string().optional(),
        })
        .strict()
        .parse(req.body);
      let output: OutputState =
        (current.live.data as OutputState | null) ?? blank;
      if (input.blank !== undefined) output = { ...output, blank: input.blank };
      else {
        const item = current.items.find((i) => i.id === input.itemId),
          slide = item?.slides.find((s) => s.id === input.slideId);
        if (!item || !slide)
          throw new ErrorResponse(
            409,
            "That slide changed or was removed. Select it again.",
          );
        if (
          item.record.revision !== input.itemRevision ||
          item.sourceHash !== input.sourceHash
        )
          throw new ErrorResponse(
            409,
            "This slide changed. Review it before sending it live.",
          );
        output = {
          itemId: item.id,
          slideId: slide.id,
          text: slide.text,
          media: slide.media,
          style: item.style,
          blank: false,
          confidence: confidenceForSlide(
            current.items,
            item.id,
            slide.id,
            output,
          ),
        };
      }
      const result = await save(
        current.live.key,
        input.revision,
        output,
        user.name,
      );
      hub.live(current.service.id, result);
      return result;
    },
  );
  app.get<{ Params: { id: string } }>("/api/slides/output/:id", async (req) => {
    const current = await output(uuid.parse(req.params.id));
    return { ...current, output: audienceOutput(current.output) };
  });
}
