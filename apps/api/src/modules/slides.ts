import { visibleServices, canSeeService } from "./service-visibility.js";
import { transposeFromKey } from "@church/music-model";
import { staffingSummaries } from "./scheduling.js";
import type { peopleAuth } from "./people.js";
import { registerThemes, themeCatalog } from "./slide-themes.js";
import {
  addServiceItem,
  duplicateServiceItem,
  removeServiceItem,
  reorderServiceItems,
} from "./planning.js";
import {
  itemMutationInput,
  orderInput,
  revisionInput,
} from "@church/planning-model";
import { mediaLibrary, validateMedia } from "./media.js";
import {
  liveCueInput,
  slidesRealtime,
  type LiveCue,
} from "./slides-realtime.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Database } from "@church/database";
import {
  services,
  serviceTypes,
  serviceItems,
  songs,
  arrangements,
  slideRecords,
} from "@church/database";
import { eq, and, gt, inArray, asc, desc, isNull } from "drizzle-orm";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  churchDefaultThemeId,
  chartChangedWarning,
  songRecordKey,
  themeBindingInput,
  resolveThemeStyle,
  preserveLegacyLineLimit,
  type ThemeBinding,
  type ThemeAppearance,
  blackoutOutput,
  confidenceForSlide,
  nextConfidenceLine,
  nextConfidenceCue,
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
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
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
  auth: ReturnType<typeof peopleAuth>,
) {
  const authenticate = async (token: string | undefined) => {
    const u = await auth.authenticate(token);
    if (u.userType !== "Admin" && !u.appAccess.includes("slides"))
      throw new ErrorResponse(403, "You do not have access to Slides.");
    return u;
  };
  const operator = auth.operator;
  await mediaLibrary(app, db, mediaDir, operator);
  await registerThemes(app, db, operator);
  app.addHook("onResponse", async (req, reply) => {
    if (reply.statusCode < 400 && req.method !== "GET") {
      if (req.url.endsWith("/auth/logout")) {
        const token = auth.token(req);
        if (token) hub.revoke(hash(token));
      }
    }
  });
  async function room(serviceId: string): Promise<Room> {
    const [service] = await db
      .select()
      .from(services)
      .where(eq(services.id, serviceId));
    if (!service) throw new ErrorResponse(404, "Service not found.");
    const [serviceType] = service.serviceTypeId
      ? await db
          .select()
          .from(serviceTypes)
          .where(eq(serviceTypes.id, service.serviceTypeId))
      : [];
    let serviceThemeId = serviceType?.defaultThemeId ?? churchDefaultThemeId;
    const rows = await db
      .select({
        item: serviceItems,
        chart: arrangements.chart,
        sourceKey: arrangements.musicalKey,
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
          ? songRecordKey(r.item.arrangementId, service.serviceTypeId)
          : `item:${r.item.id}`,
      ),
    ];
    const records = await db
      .select()
      .from(slideRecords)
      .where(inArray(slideRecords.key, keys));
    const catalog = await themeCatalog(db);
    if (!catalog.themes.some((theme) => theme.id === serviceThemeId))
      serviceThemeId = churchDefaultThemeId;
    const items = rows.map(({ item, chart, sourceKey, songTitle }) => {
      const key = item.arrangementId
          ? songRecordKey(item.arrangementId, service.serviceTypeId)
          : `item:${item.id}`,
        saved = record(
          key,
          records.find((r) => r.key === key),
        );
      const parsed = lyricLines(
        chart ??
          (service.isTemplate && item.placeholder
            ? "Song lyrics\nYour song will appear here"
            : ""),
      );
      const targetKey = item.scheduledKey;
      const lines =
        sourceKey && targetKey && targetKey !== sourceKey
          ? parsed.lines.map((line) => ({
              ...line,
              chords: line.chords?.map(({ chord, column }) => ({
                column,
                chord: transposeFromKey(chord, sourceKey, targetKey),
              })),
            }))
          : parsed.lines;
      const sourceHash = hash(
        (parsed.lines.some(
          (line) =>
            !line.text ||
            /^(?:verso|estrofa|coro|pre[- ]?coro|puente|interludio|refrain|refrán|estribillo|instrumental|final)(?:\s|$)/iu.test(
              line.section,
            ),
        )
          ? "projection-v2\n"
          : "") + (chart ?? ""),
      );
      const config = saved.data as {
        theme?: ThemeBinding;
        sourceHash?: string;
        style?: SlideStyle;
      } | null;
      const custom = customInput.safeParse(
        saved.data ?? { slides: [], style: defaultStyle },
      );
      const storedBinding =
        config?.theme ??
        (!saved.data
          ? {
              themeId: serviceThemeId,
              overrides: {},
              ...(service.serviceTypeId ? { useServiceTypeDefault: true } : {}),
            }
          : undefined);
      let binding = storedBinding?.useServiceTypeDefault
        ? { ...storedBinding, themeId: serviceThemeId }
        : storedBinding;
      if (
        binding &&
        !catalog.themes.some((theme) => theme.id === binding!.themeId)
      )
        binding = {
          ...binding,
          themeId: serviceThemeId,
          useServiceTypeDefault: true,
        };
      if (binding && item.kind === "song")
        binding = preserveLegacyLineLimit(binding, config?.style);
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
        title:
          item.title ||
          songTitle ||
          (item.kind === "song" ? "Song placeholder" : "Service item"),
        serviceDefaultThemeId: service.serviceTypeId
          ? serviceThemeId
          : undefined,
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
        lines: item.kind === "song" ? lines : [],
        warnings:
          item.kind === "song"
            ? [...parsed.warnings, ...(changed ? [chartChangedWarning] : [])]
            : [],
        slides:
          item.kind === "song"
            ? lyricSlides(lines, style)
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
          nextChords: nextConfidenceCue(items, old.itemId, old.slideId).chords,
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
        isTemplate: service.isTemplate,
        serviceTypeId: service.serviceTypeId,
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
    takeLive,
    themes: () => themeCatalog(db),
    room,
    output,
    canSeeService: (user, serviceId) => canSeeService(db, user, serviceId),
    catalog: async (user) => {
      const summaries = await staffingSummaries(db);
      const rows = await db
        .select()
        .from(services)
        .where(and(isNull(services.archivedAt), visibleServices(user)))
        .orderBy(desc(services.serviceDate), asc(services.title));
      return rows.map((row) => ({
        ...row,
        staffingStatus: row.isTemplate
          ? "empty"
          : (summaries.get(row.id) ?? "empty"),
        updatedAt: row.updatedAt.toISOString(),
        archivedAt: row.archivedAt?.toISOString() ?? null,
      }));
    },
  });
  auth.revokeUser = (id: string) => hub.revokeUser(id);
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
  app.post<{ Params: { id: string; itemId: string } }>(
    "/api/slides/services/:id/plan-items/:itemId/duplicate",
    async (req, reply) => {
      await operator(req);
      const id = uuid.parse(req.params.id);
      const itemId = uuid.parse(req.params.itemId);
      const { revision } = z
        .object({ revision: revisionInput })
        .strict()
        .parse(req.body);
      await duplicateServiceItem(db, id, revision, itemId);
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
  async function takeLive(
    serviceId: string,
    input: LiveCue,
    user: { name: string },
    originClientId?: string,
  ) {
    const current = await room(serviceId);
    if (current.service.isTemplate)
      throw new ErrorResponse(
        400,
        "Templates cannot be sent live. Create a service from the template first.",
      );
    let output: OutputState =
      (current.live.data as OutputState | null) ?? blank;
    if (input.blank !== undefined)
      output = blackoutOutput(current.items, output, {
        blank: input.blank,
        itemId: input.itemId,
      });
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
    hub.live(current.service.id, result, originClientId);
    return result;
  }
  app.put<{ Params: { id: string } }>(
    "/api/slides/services/:id/live",
    async (req) =>
      takeLive(
        uuid.parse(req.params.id),
        liveCueInput.parse(req.body),
        await operator(req),
      ),
  );
  app.get<{ Params: { id: string } }>("/api/slides/output/:id", async (req) => {
    const current = await output(uuid.parse(req.params.id));
    return { ...current, output: audienceOutput(current.output) };
  });
}
