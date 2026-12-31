import { projectionSource } from "@church/slides-model";
import {
  defaultOutputs,
  outputsInput,
  outputThemeOverridesInput,
  outputThemeRecordKey,
  itemOutputThemes,
} from "@church/slides-model";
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
  arrangementArtwork,
  slideRecords,
  slideTimings,
  slideOperators,
  resources,
  mediaAssets,
} from "@church/database";
import { eq, and, gt, inArray, asc, desc, isNull } from "drizzle-orm";
import { z } from "zod";
import { createHash } from "node:crypto";
import {
  churchDefaultThemeId,
  slidesDisplayPreferences,
  chartChangedWarning,
  songRecordKey,
  themeBindingInput,
  resolveThemeStyle,
  preserveLegacyLineLimit,
  type ThemeBinding,
  type ThemeAppearance,
  blackoutOutput,
  automationTarget,
  confidenceForSlide,
  outputForSlide,
  nextConfidencePreview,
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
  type SlideAudio,
  audioActionsFor,
  slideAudioActionsInput,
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
// Share the controller's actual theme resolution, slide breaks and custom
// slides with read-only consumers without connecting them to the live room.
export async function loadPresentation(
  db: Pick<Database, "select" | "transaction">,
  serviceId: string,
  visibility: ReturnType<typeof visibleServices>,
  includeLive = false,
) {
  const [service] = await db
    .select()
    .from(services)
    .where(and(eq(services.id, serviceId), visibility));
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
      albumArtVersion: arrangementArtwork.version,
      songId: songs.id,
    })
    .from(serviceItems)
    .leftJoin(arrangements, eq(serviceItems.arrangementId, arrangements.id))
    .leftJoin(songs, eq(arrangements.songId, songs.id))
    .leftJoin(
      arrangementArtwork,
      eq(arrangementArtwork.arrangementId, arrangements.id),
    )
    .where(eq(serviceItems.serviceId, serviceId))
    .orderBy(asc(serviceItems.position));
  const keys = [
    ...(includeLive ? [`live:${serviceId}`] : []),
    ...rows.flatMap(({ item }) => [
      item.arrangementId
        ? songRecordKey(item.arrangementId, service.serviceTypeId)
        : `item:${item.id}`,
      `audio:${item.id}`,
      outputThemeRecordKey(item.id),
    ]),
  ];
  const records = await db
    .select()
    .from(slideRecords)
    .where(inArray(slideRecords.key, keys));
  const catalog = await themeCatalog(db);
  if (!catalog.themes.some((theme) => theme.id === serviceThemeId))
    serviceThemeId = churchDefaultThemeId;
  const outputs =
    outputsInput.safeParse(serviceType?.slideOutputs).data ?? defaultOutputs;
  const liveOutputIds = new Set(
    outputs.filter(({ kind }) => kind === "audience").map(({ id }) => id),
  );
  const availableThemes = new Set(catalog.themes.map(({ id }) => id));
  const items: Room["items"] = rows.map((row) => {
    const { item, chart, sourceKey, songTitle, songId, albumArtVersion } = row;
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
    const sourceHash = hash(projectionSource(chart, parsed.lines));
    const config = saved.data as {
      theme?: ThemeBinding;
      sourceHash?: string;
      style?: SlideStyle;
    } | null;
    const custom = customInput.safeParse(
      saved.data ?? { slides: [], style: defaultStyle },
    );
    const storedAudio = records.find((r) => r.key === `audio:${item.id}`);
    const audioActions =
      storedAudio && slideAudioActionsInput.parse(storedAudio.data);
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
    if (changed) style = { ...style, lyricBoxes: undefined };
    const outputRecord = records.find(
      ({ key }) => key === outputThemeRecordKey(item.id),
    );
    const overrides = outputThemeOverridesInput.safeParse(
      outputRecord?.data,
    ).data;
    const outputThemeOverrides =
      overrides &&
      Object.fromEntries(
        Object.entries(overrides).filter(
          ([id, themeId]) =>
            liveOutputIds.has(id) && availableThemes.has(themeId),
        ),
      );
    return {
      id: item.id,
      ...(outputRecord
        ? { outputThemeOverrides, outputThemeRevision: outputRecord.revision }
        : {}),
      title:
        item.title ||
        songTitle ||
        (item.kind === "song" ? "Song placeholder" : "Service item"),
      serviceDefaultThemeId: service.serviceTypeId ? serviceThemeId : undefined,
      kind: item.kind,
      arrangementId: item.arrangementId,
      albumArtVersion,
      songId,
      scheduledKey: item.scheduledKey,
      ...(audioActions
        ? { audioActions, audioRevision: storedAudio!.revision }
        : {}),
      ...(item.kind !== "song" && custom.success && custom.data.audio
        ? { audio: custom.data.audio }
        : {}),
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
  return {
    service,
    items,
    outputs,
    catalog,
    live: record(
      `live:${serviceId}`,
      records.find((r) => r.key === `live:${serviceId}`),
    ),
  };
}
export async function saveSlideRecord(
  tx: Pick<Database, "insert" | "update">,
  key: string,
  revision: number,
  data: unknown,
  name: string,
) {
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
}
export async function slides(
  app: FastifyInstance,
  db: Database,
  mediaDir: string,
  auth: ReturnType<typeof peopleAuth>,
) {
  const authenticate = async (token: string | undefined, discovery = false) => {
    const u = await auth.authenticate(token);
    if (
      u.userType !== "Admin" &&
      !u.appAccess.includes("slides") &&
      !(discovery && u.appAccess.includes("charts"))
    )
      throw new ErrorResponse(403, "You do not have access to Slides.");
    return u;
  };
  const operator = auth.operator;
  const displayPath = "/api/slides/preferences/display";
  const display = { accentColor: slideOperators.slidesAccentColor };
  app.get(displayPath, async (req, reply) => {
    const user = await operator(req);
    const [preferences] = await db
      .select(display)
      .from(slideOperators)
      .where(eq(slideOperators.id, user.id));
    return reply.header("Cache-Control", "private, no-store").send(preferences);
  });
  app.patch(displayPath, async (req) => {
    const user = await operator(req);
    const { accentColor } = slidesDisplayPreferences.parse(req.body);
    const [preferences] = await db
      .update(slideOperators)
      .set({ slidesAccentColor: accentColor?.toLowerCase() ?? null })
      .where(eq(slideOperators.id, user.id))
      .returning(display);
    return preferences;
  });
  const uploadBackground = await mediaLibrary(app, db, mediaDir, operator);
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
    const { service, items, outputs, catalog, live } = await loadPresentation(
      db,
      serviceId,
      undefined,
      true,
    );
    // One lookup for the whole service. The host keeps this with its offline
    // room so a cue never needs a request while the music is playing.
    const arrangementIds = [
      ...new Set(
        items.flatMap((item) =>
          item.arrangementId ? [item.arrangementId] : [],
        ),
      ),
    ];
    const timings = arrangementIds.length
      ? await db
          .select({
            arrangementId: slideTimings.arrangementId,
            musicalKey: slideTimings.musicalKey,
            trackId: slideTimings.trackId,
            markers: slideTimings.markers,
          })
          .from(slideTimings)
          .where(inArray(slideTimings.arrangementId, arrangementIds))
      : [];
    const trackTimings = timings.filter(
      (sheet) =>
        sheet.markers.length &&
        items.some(
          (item) =>
            item.arrangementId === sheet.arrangementId &&
            (!item.scheduledKey || item.scheduledKey === sheet.musicalKey),
        ),
    );
    const old = live.data as OutputState | null;
    if (old?.confidence && !old.automation?.loop)
      live.data = {
        ...old,
        confidence: {
          ...old.confidence,
          ...nextConfidencePreview(items, old.itemId, old.slideId),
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
    const themeIds = new Set([
      ...outputs.flatMap((output) =>
        output.kind === "audience" && output.themeId ? [output.themeId] : [],
      ),
      ...items.flatMap((item) =>
        Object.values(item.outputThemeOverrides ?? {}),
      ),
    ]);
    const outputThemes = Object.fromEntries(
      catalog.themes
        .filter(({ id }) => themeIds.has(id))
        .map(({ id, style }) => [id, style]),
    );
    if (old) {
      const frame = live.data as OutputState;
      const item = items.find(({ id }) => id === frame.itemId);
      live.data = {
        ...frame,
        outputThemeOverrides: itemOutputThemes(
          item?.outputThemeOverrides,
          outputThemes,
        ),
      };
    }
    return {
      outputs,
      outputThemes,
      service: {
        id: service.id,
        title: service.title,
        isTemplate: service.isTemplate,
        serviceTypeId: service.serviceTypeId,
        revision: service.revision,
        archivedAt: service.archivedAt?.toISOString() ?? null,
        startsAt:
          service.serviceDate && service.startTime
            ? new Date(
                service.serviceDate + "T" + service.startTime + ":00",
              ).getTime()
            : undefined,
      },
      items,
      live,
      ...(trackTimings.length ? { trackTimings } : {}),
      peers: hub.peers(serviceId),
    };
  }
  async function output(serviceId: string) {
    const current = await room(serviceId);
    return {
      revision: current.live.revision,
      outputs: current.outputs,
      outputThemes: current.outputThemes,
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
      path !== displayPath &&
      path !== "/mcp" &&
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
      return saveSlideRecord(tx, key, revision, data, name);
    });
  }
  async function validateAudio(audio: SlideAudio) {
    const matched =
      audio.source === "media"
        ? await db
            .select({ id: mediaAssets.id })
            .from(mediaAssets)
            .where(
              and(
                eq(mediaAssets.id, audio.id),
                eq(mediaAssets.kind, "audio"),
                isNull(mediaAssets.deletedAt),
              ),
            )
            .limit(1)
        : await db
            .select({ id: resources.id })
            .from(resources)
            .innerJoin(
              arrangements,
              eq(arrangements.id, resources.arrangementId),
            )
            .innerJoin(songs, eq(songs.id, arrangements.songId))
            .where(
              and(
                eq(arrangements.id, audio.arrangementId),
                eq(songs.id, audio.songId),
                isNull(resources.deletedAt),
                isNull(arrangements.deletedAt),
                isNull(songs.deletedAt),
                audio.trackId.startsWith("multitrack:")
                  ? and(
                      eq(resources.kind, "stem"),
                      eq(resources.musicalKey, audio.trackId.slice(11)),
                    )
                  : and(
                      eq(resources.kind, "practice"),
                      eq(resources.id, audio.trackId),
                    ),
              ),
            )
            .limit(1);
    if (!matched.length)
      throw new ErrorResponse(400, "Audio track is unavailable.");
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
      if (
        item.kind === "song" &&
        user.userType !== "Admin" &&
        !user.appAccess.includes("songs")
      )
        throw new ErrorResponse(
          403,
          "Songs access is required to edit song slides.",
        );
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

        data = {
          sourceHash: item.sourceHash,
          style,
          ...(linked.success ? { theme: linked.data.theme } : {}),
        };
      } else {
        const custom = customInput.parse(input.data);
        const audio = custom.audio;
        // Existing attachments may be in Trash; only validate when choosing a new one.
        if (audio && JSON.stringify(audio) !== JSON.stringify(item.audio)) {
          await validateAudio(audio);
        }
        data = custom;
      }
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
        mediaData.style?.watermark?.image,
        link?.overrides.watermark?.image,
        ...(link?.overrides.backgroundMedia
          ? [link.overrides.backgroundMedia]
          : []),
        ...(mediaData.slides?.map((s) => s.media) ?? []),
      ]);
      return save(item.record.key, input.revision, data, user.name);
    },
  );
  app.put<{ Params: { id: string; itemId: string } }>(
    "/api/slides/services/:id/items/:itemId/audio-actions",
    async (req) => {
      const user = await operator(req);
      const current = await room(uuid.parse(req.params.id));
      const item = current.items.find(
        ({ id }) => id === uuid.parse(req.params.itemId),
      );
      if (!item) throw new ErrorResponse(404, "Service item no longer exists.");
      if (
        item.kind === "song" &&
        user.userType !== "Admin" &&
        !user.appAccess.includes("songs")
      )
        throw new ErrorResponse(
          403,
          "Songs access is required to edit song slides.",
        );
      if (current.service.archivedAt)
        throw new ErrorResponse(
          409,
          "Restore the service before editing slides.",
        );
      const { revision, data } = z
        .object({
          revision: z.number().int().min(0),
          data: slideAudioActionsInput,
        })
        .strict()
        .parse(req.body);
      if (
        item.kind === "song" &&
        (data.playlist.length || data.sourceHash !== item.sourceHash)
      )
        throw new ErrorResponse(
          409,
          "The library chart changed. Reload this editor to review the new lyrics.",
        );
      for (const id of [data.startSlideId, data.stopSlideId])
        if (id && !item.slides.some((slide) => slide.id === id))
          throw new ErrorResponse(
            409,
            "An audio cue refers to a slide that changed or was removed.",
          );
      const existing = new Set(
        audioActionsFor(item).playlist.map((audio) => JSON.stringify(audio)),
      );
      const additions = new Map(
        data.playlist.map((audio) => [JSON.stringify(audio), audio]),
      );
      for (const [key, audio] of additions)
        if (!existing.has(key)) await validateAudio(audio);
      return save(`audio:${item.id}`, revision, data, user.name);
    },
  );
  app.put<{ Params: { id: string; itemId: string } }>(
    "/api/slides/services/:id/items/:itemId/output-themes",
    async (req) => {
      const user = await operator(req);
      const current = await room(uuid.parse(req.params.id));
      const item = current.items.find(
        ({ id }) => id === uuid.parse(req.params.itemId),
      );
      if (!item) throw new ErrorResponse(404, "Service item no longer exists.");
      if (
        item.kind === "song" &&
        user.userType !== "Admin" &&
        !user.appAccess.includes("songs")
      )
        throw new ErrorResponse(
          403,
          "Songs access is required to edit song slides.",
        );
      if (current.service.archivedAt)
        throw new ErrorResponse(
          409,
          "Restore the service before editing slides.",
        );
      const { revision, overrides } = z
        .object({
          revision: z.number().int().min(0),
          overrides: outputThemeOverridesInput,
        })
        .strict()
        .parse(req.body);
      const liveOutputs = new Set(
        current.outputs
          ?.filter(({ kind }) => kind === "audience")
          .map(({ id }) => id),
      );
      const themes = new Set(
        (await themeCatalog(db)).themes.map(({ id }) => id),
      );
      for (const [outputId, themeId] of Object.entries(overrides)) {
        if (!liveOutputs.has(outputId))
          throw new ErrorResponse(
            400,
            "This live output is no longer available.",
          );
        if (!themes.has(themeId))
          throw new ErrorResponse(400, "This theme is no longer available.");
      }
      return save(
        outputThemeRecordKey(item.id),
        revision,
        overrides,
        user.name,
      );
    },
  );
  const slideTimers = new Map<
    string,
    { revision: number; timer?: ReturnType<typeof setTimeout> }
  >();
  app.addHook("onClose", async () => {
    for (const { timer } of slideTimers.values()) clearTimeout(timer);
    slideTimers.clear();
  });

  function scheduleAdvance(
    serviceId: string,
    saved: RecordState,
    output: OutputState,
    user: { name: string },
  ) {
    const previous = slideTimers.get(serviceId);
    if (previous && previous.revision >= saved.revision) return;
    clearTimeout(previous?.timer);
    const at = !output.blank ? output.automation?.at : undefined;
    if (at === undefined) {
      slideTimers.delete(serviceId);
      return;
    }
    const entry: { revision: number; timer?: ReturnType<typeof setTimeout> } = {
      revision: saved.revision,
    };
    slideTimers.set(serviceId, entry);
    const deadline = at;
    function wait() {
      entry.timer = setTimeout(
        async () => {
          if (slideTimers.get(serviceId) !== entry) return;
          if (!hub.hasViewers(serviceId)) {
            slideTimers.delete(serviceId);
            return;
          }
          if (Date.now() < deadline) {
            wait();
            return;
          }
          try {
            await takeLive(
              serviceId,
              { revision: saved.revision },
              user,
              undefined,
              "timer",
            );
          } catch (error) {
            if (!(
              error instanceof ErrorResponse &&
              [404, 409].includes(error.statusCode)
            ))
              app.log.error(
                { err: error, serviceId },
                "Could not advance timed slide",
              );
          } finally {
            if (slideTimers.get(serviceId) === entry)
              slideTimers.delete(serviceId);
          }
        },
        Math.max(0, Math.min(deadline - Date.now(), 2147483647)),
      );
      entry.timer.unref();
    }
    wait();
  }

  async function takeLive(
    serviceId: string,
    input: LiveCue,
    user: { name: string },
    originClientId?: string,
    timer?: "timer",
  ): Promise<RecordState> {
    const current = await room(serviceId);
    if (current.service.isTemplate)
      throw new ErrorResponse(
        400,
        "Templates cannot be sent live. Create a service from the template first.",
      );
    let output: OutputState =
      (current.live.data as OutputState | null) ?? blank;
    if (input.revision !== current.live.revision)
      throw new ErrorResponse(409, "The live slide changed. Try again.");
    const reason = timer ?? input.automation;
    const target = reason ? automationTarget(current, output, reason) : input;
    if (!target) return current.live;
    if ("blank" in target && target.blank !== undefined) {
      output = blackoutOutput(current, output, {
        blank: target.blank,
        itemId: target.itemId,
      });
    } else {
      const item = current.items.find((entry) => entry.id === target.itemId);
      const slide = item?.slides.find(
        (entry) =>
          entry.id === ("slideId" in target ? target.slideId : undefined),
      );
      if (!item || !slide)
        throw new ErrorResponse(
          409,
          "That slide changed or was removed. Select it again.",
        );
      if (
        !reason &&
        (item.record.revision !== input.itemRevision ||
          item.sourceHash !== input.sourceHash)
      )
        throw new ErrorResponse(
          409,
          "This slide changed. Review it before sending it live.",
        );
      output = outputForSlide(current, item, slide, output);
    }
    const result = await save(
      current.live.key,
      input.revision,
      output,
      user.name,
    );
    hub.live(current.service.id, result, reason ? undefined : originClientId);
    scheduleAdvance(current.service.id, result, output, user);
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
  return { refresh: () => hub.changed(), uploadBackground };
}
