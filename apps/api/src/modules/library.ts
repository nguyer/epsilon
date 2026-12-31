import { createWaveforms } from "./audio-waveform.js";
import { timingRoutes, reconcileChartTimings } from "./slide-timings.js";
import { transferRoutes } from "./file-transfers.js";
import { isDeepStrictEqual } from "node:util";
import { crc32 } from "node:zlib";
import {
  stemZipLimit,
  audioLimit,
  invalidZip,
  isZip,
  stemFiles,
} from "./stem-archive.js";
import { libraryTagFields, libraryTagRoutes } from "./library-tags.js";
import { visibleServices } from "./service-visibility.js";
import { parseFile } from "music-metadata";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { Database } from "@church/database";
import {
  songs,
  songFolders,
  slideTimings,
  arrangements,
  arrangementArtwork,
  resources,
  libraryTags,
  serviceItems,
  services,
  serviceTypes,
  pads,
} from "@church/database";
import {
  eq,
  asc,
  desc,
  and,
  isNull,
  isNotNull,
  inArray,
  getTableColumns,
  sql,
} from "drizzle-orm";
import {
  songInput,
  arrangementInput,
  resourceKind,
  musicalKeyInput,
  stemPartInput,
  inferStemPart,
  padInput,
  type AlbumArt,
  type ChartSongSummary,
  type LibraryTag,
  type SongSchedulingHistory,
} from "@church/music-model";
import { z } from "zod";
import type { peopleAuth } from "./people.js";
import { createHash, randomUUID } from "node:crypto";
import { createMediaStorage, temporaryMediaFile } from "../storage.js";
import { enforceStorageQuota } from "../storage-quota.js";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { RequestError } from "./planning.js";
import { profilePhoto, squarePhotoLimit } from "./profile-photo.js";
const id = z.string().uuid();
const songActive = sql`exists(select 1 from ${songs} where ${songs.id}=${arrangements.songId} and ${songs.deletedAt} is null)`;
const parentActive = sql`(${resources.padId} is not null or exists(select 1 from ${arrangements} inner join ${songs} on ${songs.id}=${arrangements.songId} where ${arrangements.id}=${resources.arrangementId} and ${arrangements.deletedAt} is null and ${songs.deletedAt} is null))`;
export async function saveAlbumArt(
  db: Database,
  arrangementId: string,
  bytes: Buffer,
  options?: {
    authorize: () => Promise<void>;
    saved?: (
      tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
    ) => Promise<void>;
  },
) {
  const image = await profilePhoto(bytes, true);
  const version = createHash("sha256").update(image).digest("hex");
  await options?.authorize();
  const saved = await db.transaction(async (tx) => {
    const [owner] = await tx
      .select({ id: arrangements.id })
      .from(arrangements)
      .innerJoin(songs, eq(songs.id, arrangements.songId))
      .where(
        and(
          eq(arrangements.id, arrangementId),
          isNull(arrangements.deletedAt),
          isNull(songs.deletedAt),
        ),
      )
      .for("update");
    if (!owner) return false;
    await tx
      .insert(arrangementArtwork)
      .values({ arrangementId, version, image })
      .onConflictDoUpdate({
        target: arrangementArtwork.arrangementId,
        set: { version, image },
      });
    await options?.saved?.(tx);
    return true;
  });
  if (!saved) throw new RequestError(404, "Arrangement not found");
  return { version };
}

export async function library(
  app: FastifyInstance,
  db: Database,
  mediaDir: string,
  auth: ReturnType<typeof peopleAuth>,
) {
  const storage = createMediaStorage(mediaDir);
  const waveform = createWaveforms(storage);
  app.get("/api/arrangements/:id/waveform/:resourceId", async (req, reply) => {
    await auth.requireApps(req, "songs");
    const { id: arrangementId, resourceId } = z
      .object({ id, resourceId: id })
      .parse(req.params);
    const [row] = await db
      .select({ mime: resources.mime, key: resources.storageKey })
      .from(resources)
      .where(
        and(
          eq(resources.id, resourceId),
          eq(resources.arrangementId, arrangementId),
          isNull(resources.deletedAt),
          parentActive,
        ),
      );
    if (!row || !row.mime.startsWith("audio/"))
      return reply.code(404).send({ message: "Track not found" });
    try {
      const peaks = await waveform(row.key, row.mime);
      if (!peaks)
        return reply
          .code(503)
          .header("Retry-After", "1")
          .send({ message: "Waveform busy" });
      return reply
        .type("application/octet-stream")
        .header("Cache-Control", "private, no-store")
        .send(peaks);
    } catch {
      return reply.code(422).send({ message: "Waveform unavailable" });
    }
  });
  timingRoutes(app, db);
  libraryTagRoutes(app, db);
  transferRoutes(app, db, storage, auth);
  app.get("/api/pads", async (req) => {
    const user = await auth.requireApps(req, "songs", "charts", "slides");
    const includeTrash =
      user.userType === "Admin" || user.appAccess.includes("songs");
    const rows = await db
      .select({
        pad: pads,
        file: {
          id: resources.id,
          name: resources.name,
          kind: resources.kind,
          musicalKey: resources.musicalKey,
          mime: resources.mime,
          bytes: resources.bytes,
          deletedAt: resources.deletedAt,
        },
      })
      .from(pads)
      .leftJoin(
        resources,
        and(
          eq(resources.padId, pads.id),
          includeTrash ? undefined : isNull(resources.deletedAt),
        ),
      )
      .orderBy(
        asc(pads.name),
        asc(pads.id),
        asc(resources.name),
        asc(resources.id),
      );
    type File = Omit<NonNullable<(typeof rows)[number]["file"]>, "deletedAt">;
    const result = new Map<
      string,
      { id: string; name: string; resources: File[]; trashedResources: File[] }
    >();
    for (const { pad, file } of rows) {
      let entry = result.get(pad.id);
      if (!entry) {
        entry = { ...pad, resources: [], trashedResources: [] };
        result.set(pad.id, entry);
      }
      if (file) {
        const { deletedAt, ...resource } = file;
        (deletedAt ? entry.trashedResources : entry.resources).push(resource);
      }
    }
    return [...result.values()];
  });
  app.post("/api/pads", async (req, reply) => {
    await auth.requireApps(req, "songs");
    const [pad] = await db
      .insert(pads)
      .values(padInput.parse(req.body))
      .returning();
    return reply.code(201).send(pad);
  });
  app.put<{ Params: { id: string } }>("/api/pads/:id", async (req, reply) => {
    await auth.requireApps(req, "songs");
    const [pad] = await db
      .update(pads)
      .set(padInput.parse(req.body))
      .where(eq(pads.id, id.parse(req.params.id)))
      .returning();
    return pad ?? reply.code(404).send({ message: "Pad not found" });
  });
  async function authorizePadResource(resourceId: string, req: FastifyRequest) {
    const [owner] = await db
      .select({ id: resources.id })
      .from(resources)
      .where(and(eq(resources.id, resourceId), isNotNull(resources.padId)));
    if (owner) await auth.requireApps(req, "songs");
  }
  app.get("/api/songs/charts", async (req) => {
    if ((req.query as { offline?: string }).offline === "true") {
      await auth.requireApps(req, "charts");
      // Only active ChordPro documents. PDFs, audio, and scheduling data
      // remain in their own permission and download paths.
      const rows = await db
        .select({
          song: getTableColumns(songs),
          folderName: songFolders.name,
          arrangement: arrangements,
          albumArtVersion: arrangementArtwork.version,
        })
        .from(songs)
        .innerJoin(arrangements, eq(songs.id, arrangements.songId))
        .leftJoin(songFolders, eq(songs.folderId, songFolders.id))
        .leftJoin(
          arrangementArtwork,
          eq(arrangements.id, arrangementArtwork.arrangementId),
        )
        .where(
          and(
            isNull(songs.deletedAt),
            isNull(arrangements.deletedAt),
            sql`${arrangements.chart} ~ '[^[:space:]]'`,
          ),
        )
        .orderBy(asc(songs.title), asc(arrangements.name));
      type Row = (typeof rows)[number];
      const grouped = new Map<
        string,
        Row["song"] & {
          folderName: string | null;
          arrangements: (Row["arrangement"] & {
            albumArtVersion?: string;
            resources: never[];
            trashedResources: never[];
          })[];
        }
      >();
      for (const { song, folderName, arrangement, albumArtVersion } of rows) {
        let entry = grouped.get(song.id);
        if (!entry) {
          entry = { ...song, folderName, arrangements: [] };
          grouped.set(song.id, entry);
        }
        entry.arrangements.push({
          ...arrangement,
          albumArtVersion: albumArtVersion ?? undefined,
          resources: [],
          trashedResources: [],
        });
      }
      return [...grouped.values()];
    }
    const { includeFolders } = z
      .object({ includeFolders: z.literal("true").optional() })
      .parse(req.query);
    const rows = await db
      .select({
        song: {
          id: songs.id,
          title: songs.title,
          author: songs.author,
          folderId: songs.folderId,
        },
        arrangement: { id: arrangements.id, name: arrangements.name },
        albumArtVersion: arrangementArtwork.version,
        chart: sql<boolean>`coalesce(${arrangements.chart} ~ '[^[:space:]]', false)`,
        pdf: {
          id: resources.id,
          name: resources.name,
          musicalKey: resources.musicalKey,
        },
      })
      .from(songs)
      .leftJoin(
        arrangements,
        and(eq(arrangements.songId, songs.id), isNull(arrangements.deletedAt)),
      )
      .leftJoin(
        arrangementArtwork,
        eq(arrangementArtwork.arrangementId, arrangements.id),
      )
      .leftJoin(
        resources,
        and(
          eq(resources.arrangementId, arrangements.id),
          eq(resources.kind, "pdf"),
          isNull(resources.deletedAt),
        ),
      )
      .where(isNull(songs.deletedAt))
      .orderBy(
        asc(songs.title),
        asc(songs.id),
        asc(arrangements.name),
        asc(arrangements.id),
        asc(resources.name),
        asc(resources.id),
      );
    const catalog = new Map<string, ChartSongSummary>();
    for (const { song, arrangement, albumArtVersion, chart, pdf } of rows) {
      let entry = catalog.get(song.id);
      if (!entry) {
        entry = { ...song, arrangements: [] };
        catalog.set(song.id, entry);
      }
      if (!arrangement) continue;
      let group = entry.arrangements.at(-1);
      if (group?.id !== arrangement.id) {
        group = {
          ...arrangement,
          ...(albumArtVersion ? { albumArtVersion } : {}),
          chart,
          pdfs: [],
        };
        entry.arrangements.push(group);
      }
      if (pdf)
        group.pdfs.push({
          id: pdf.id,
          name: pdf.name,
          musicalKey: musicalKeyInput.parse(pdf.musicalKey),
        });
    }
    const entries = [...catalog.values()];
    return includeFolders
      ? { songs: entries, folders: await listSongFolders() }
      : entries;
  });
  app.get("/api/songs", async (req) => {
    const { trashed, summary, planning, offline } = z
      .object({
        trashed: z.enum(["true", "false"]).default("false"),
        offline: z.literal("true").optional(),
        summary: z.literal("true").optional(),
        planning: z.literal("true").optional(),
      })
      .parse(req.query);
    const viewer = summary ? await auth.requireApps(req, "songs") : undefined;
    const rows = await db
      .select()
      .from(songs)
      .where(
        trashed === "true"
          ? isNotNull(songs.deletedAt)
          : isNull(songs.deletedAt),
      )
      .orderBy(asc(songs.title));
    if (!rows.length) return [];
    const links = await db
      .select({ songId: libraryTags.songId, ...libraryTagFields })
      .from(libraryTags)
      .where(
        and(
          isNull(libraryTags.arrangementId),
          inArray(
            libraryTags.songId,
            rows.map(({ id }) => id),
          ),
        ),
      )
      .orderBy(asc(libraryTags.normalizedName));
    const tags = new Map<string, LibraryTag[]>();
    for (const { songId, ...tag } of links) {
      const list = tags.get(songId);
      if (list) list.push(tag);
      else tags.set(songId, [tag]);
    }
    const covers = await db
      .select({
        songId: arrangements.songId,
        arrangementId: arrangementArtwork.arrangementId,
        version: arrangementArtwork.version,
      })
      .from(arrangements)
      .innerJoin(
        arrangementArtwork,
        eq(arrangementArtwork.arrangementId, arrangements.id),
      )
      .where(
        and(
          inArray(
            arrangements.songId,
            rows.map(({ id }) => id),
          ),
          trashed === "true" ? undefined : isNull(arrangements.deletedAt),
        ),
      )
      .orderBy(asc(arrangements.name), asc(arrangements.id));
    const artwork = new Map<string, AlbumArt[]>();
    for (const { songId, ...cover } of covers) {
      const list = artwork.get(songId) ?? [];
      if (
        list.length < 2 &&
        !list.some(({ version }) => version === cover.version)
      ) {
        list.push(cover);
        artwork.set(songId, list);
      }
    }
    const list = rows.map((song) => ({
      ...song,
      tags: tags.get(song.id) ?? [],
      albumArt: artwork.get(song.id) ?? [],
    }));
    if (planning) {
      const planner = await auth.requireApps(req, "plans");
      // Slides needs lyrics for offline additions. Songs already caches the full charts.
      const includeChart =
        planner.userType !== "Admin" &&
        planner.appAccess.includes("slides") &&
        !planner.appAccess.includes("songs");
      const options = await db
        .select({
          ...(includeChart ? { chart: arrangements.chart } : {}),
          id: arrangements.id,
          songId: arrangements.songId,
          name: arrangements.name,
          musicalKey: arrangements.musicalKey,
          durationSeconds: arrangements.durationSeconds,
          albumArtVersion: arrangementArtwork.version,
        })
        .from(arrangements)
        .leftJoin(
          arrangementArtwork,
          eq(arrangementArtwork.arrangementId, arrangements.id),
        )
        .where(isNull(arrangements.deletedAt))
        .orderBy(asc(arrangements.name));
      const groups = new Map<string, typeof options>();
      for (const option of options) {
        const group = groups.get(option.songId) ?? [];
        group.push(option);
        groups.set(option.songId, group);
      }
      return list.map((song) => ({
        ...song,
        arrangements: groups.get(song.id) ?? [],
      }));
    }
    if (!viewer) return list;
    const songIds = rows.map(({ id }) => id);
    const [assets, schedule] = await Promise.all([
      db
        .select({
          songId: arrangements.songId,
          shortestSeconds: sql<
            number | null
          >`min(${arrangements.durationSeconds})`,
          longestSeconds: sql<
            number | null
          >`max(${arrangements.durationSeconds})`,
          hasPdf: sql<boolean>`coalesce(bool_or(${resources.kind} = 'pdf'), false)`,
          hasTracks: sql<boolean>`coalesce(bool_or(${resources.kind} in ('practice', 'stem')), false)`,
        })
        .from(arrangements)
        .leftJoin(
          resources,
          and(
            eq(resources.arrangementId, arrangements.id),
            isNull(resources.deletedAt),
          ),
        )
        .where(
          and(
            inArray(arrangements.songId, songIds),
            isNull(arrangements.deletedAt),
          ),
        )
        .groupBy(arrangements.songId),
      db
        .select({
          songId: arrangements.songId,
          lastScheduled: sql<
            string | null
          >`(max(${services.serviceDate}) filter (where ${services.serviceDate} <= current_date))::text`,
          lastScheduledServiceId: sql<string | null>`(array_agg(
            ${services.id} order by ${services.serviceDate} desc,
            ${services.startTime} desc nulls last, ${services.id}
          ) filter (where ${services.serviceDate} <= current_date))[1]`,
          timesScheduled: sql<number>`count(distinct ${services.id})`.mapWith(
            Number,
          ),
        })
        .from(arrangements)
        .innerJoin(
          serviceItems,
          eq(serviceItems.arrangementId, arrangements.id),
        )
        .innerJoin(services, eq(services.id, serviceItems.serviceId))
        .where(
          and(
            inArray(arrangements.songId, songIds),
            eq(serviceItems.kind, "song"),
            eq(services.isTemplate, false),
            visibleServices(viewer, "plans"),
          ),
        )
        .groupBy(arrangements.songId),
    ]);
    const assetsBySong = new Map(
      assets.map(({ songId, ...entry }) => [songId, entry]),
    );
    const scheduleBySong = new Map(
      schedule.map(({ songId, ...entry }) => [songId, entry]),
    );
    const summaries = list.map((song) => ({
      ...song,
      shortestSeconds: null,
      longestSeconds: null,
      hasPdf: false,
      hasTracks: false,
      lastScheduled: null,
      lastScheduledServiceId: null,
      timesScheduled: 0,
      ...assetsBySong.get(song.id),
      ...scheduleBySong.get(song.id),
    }));
    if (!offline || trashed === "true") return summaries;
    // A constant number of queries even for a large library. No file bodies or
    // media storage keys are included in the offline snapshot.
    const parts = await db
      .select()
      .from(arrangements)
      .where(
        and(
          isNull(arrangements.deletedAt),
          inArray(arrangements.songId, songIds),
        ),
      )
      .orderBy(asc(arrangements.name));
    const bySong = new Map<string, typeof parts>();
    for (const part of parts) {
      const group = bySong.get(part.songId) ?? [];
      group.push(part);
      bySong.set(part.songId, group);
    }
    const versions = new Map(covers.map((c) => [c.arrangementId, c.version]));
    return summaries.map((song) => ({
      ...song,
      arrangements: (bySong.get(song.id) ?? []).map((a) => ({
        ...a,
        albumArtVersion: versions.get(a.id),
        resources: [],
        trashedResources: [],
      })),
    }));
  });
  // Compare under a row lock, so a change between the client's three-way
  // merge and its write cannot silently overwrite another editor.
  app.patch<{ Params: { id: string } }>(
    "/api/songs/:id/offline",
    async (req, reply) => {
      await auth.requireApps(req, "songs");
      const songId = id.parse(req.params.id);
      const change = z
        .discriminatedUnion("kind", [
          z.object({
            kind: z.literal("song"),
            base: songInput,
            value: songInput,
          }),
          z.object({
            kind: z.literal("arrangement"),
            id,
            base: arrangementInput,
            value: arrangementInput,
          }),
        ])
        .parse(req.body);
      const status = await db.transaction(async (tx) => {
        const [song] = await tx
          .select()
          .from(songs)
          .where(and(eq(songs.id, songId), isNull(songs.deletedAt)))
          .for("update");
        if (!song) return 404;
        if (change.kind === "song") {
          if (!isDeepStrictEqual(songInput.parse(song), change.base))
            return 409;
          await tx.update(songs).set(change.value).where(eq(songs.id, songId));
        } else {
          const [part] = await tx
            .select()
            .from(arrangements)
            .where(
              and(
                eq(arrangements.id, change.id),
                eq(arrangements.songId, songId),
                isNull(arrangements.deletedAt),
              ),
            )
            .for("update");
          if (!part) return 404;
          if (!isDeepStrictEqual(arrangementInput.parse(part), change.base))
            return 409;
          await tx
            .update(arrangements)
            .set(change.value)
            .where(eq(arrangements.id, change.id));
          await reconcileChartTimings(
            tx,
            part.id,
            part.chart,
            change.value.chart,
          );
        }
        return 200;
      });
      return status === 200
        ? { ok: true }
        : reply.code(status).send({
            message: status === 409 ? "Review changes" : "Song not found",
          });
    },
  );
  function listSongFolders() {
    return db.select().from(songFolders).orderBy(asc(songFolders.name));
  }
  app.get("/api/songs/folders", async (req) => {
    await auth.requireApps(req, "songs");
    return listSongFolders();
  });
  app.post("/api/songs/folders", async (req, reply) => {
    const data = z
      .object({ name: z.string().trim().min(1).max(100) })
      .strict()
      .parse(req.body);
    const [folder] = await db
      .insert(songFolders)
      .values(data)
      .onConflictDoNothing()
      .returning();
    return folder
      ? reply.code(201).send(folder)
      : reply
          .code(409)
          .send({ message: "A folder with that name already exists." });
  });
  const folderIdInput = id.nullable();
  async function folderExists(folderId: string | null) {
    if (folderId === null) return true;
    const [folder] = await db
      .select({ id: songFolders.id })
      .from(songFolders)
      .where(eq(songFolders.id, folderId));
    return !!folder;
  }
  app.patch<{ Params: { id: string } }>(
    "/api/songs/:id/folder",
    async (req, reply) => {
      const songId = id.parse(req.params.id);
      const { folderId } = z
        .object({ folderId: folderIdInput })
        .strict()
        .parse(req.body);
      if (!(await folderExists(folderId)))
        return reply.code(404).send({ message: "Folder not found." });
      const [row] = await db
        .update(songs)
        .set({ folderId })
        .where(and(eq(songs.id, songId), isNull(songs.deletedAt)))
        .returning({ id: songs.id, folderId: songs.folderId });
      return row ?? reply.code(404).send({ message: "Song not found" });
    },
  );
  for (const restore of [false, true])
    app.route<{ Params: { id: string } }>({
      method: restore ? "POST" : "DELETE",
      url: `/api/songs/:id${restore ? "/restore" : ""}`,
      handler: async (req, reply) => {
        const [song] = await db
          .update(songs)
          .set({ deletedAt: restore ? null : new Date() })
          .where(eq(songs.id, id.parse(req.params.id)))
          .returning({ id: songs.id });
        return song
          ? { ...song, removed: !restore }
          : reply.code(404).send({ message: "Song not found" });
      },
    });
  // Device-generated IDs survive a lost response. A retry can acknowledge
  // the same creation but must never replace a newer edit or revive trash.
  app.put<{ Params: { id: string } }>(
    "/api/songs/:id/offline",
    async (req, reply) => {
      await auth.requireApps(req, "songs");
      const songId = id.parse(req.params.id);
      const create = z
        .discriminatedUnion("kind", [
          z.object({
            kind: z.literal("song"),
            folderId: folderIdInput,
            defaultId: id,
            value: songInput,
          }),
          z.object({
            kind: z.literal("arrangement"),
            id,
            value: arrangementInput,
          }),
        ])
        .parse(req.body);
      const status = await db.transaction(async (tx) => {
        if (create.kind === "song") {
          // A removed folder has the same effect as deleting it after upload.
          const [folder] = create.folderId
            ? await tx
                .select({ id: songFolders.id })
                .from(songFolders)
                .where(eq(songFolders.id, create.folderId))
                .for("key share")
            : [];
          const [created] = await tx
            .insert(songs)
            .values({
              id: songId,
              ...create.value,
              folderId: folder?.id ?? null,
            })
            .onConflictDoNothing()
            .returning({ id: songs.id });
          if (created) {
            const [part] = await tx
              .insert(arrangements)
              .values({
                id: create.defaultId,
                songId,
                name: "Default",
                musicalKey: "G",
              })
              .onConflictDoNothing()
              .returning({ id: arrangements.id });
            if (!part) throw new RequestError(409, "Review changes");
            return 201;
          }
        }
        const [parent] = await tx
          .select({ id: songs.id })
          .from(songs)
          .where(and(eq(songs.id, songId), isNull(songs.deletedAt)))
          .for("update");
        if (!parent) return 404;
        if (create.kind === "arrangement") {
          const [created] = await tx
            .insert(arrangements)
            .values({ id: create.id, songId, ...create.value })
            .onConflictDoNothing()
            .returning({ id: arrangements.id });
          if (created) return 201;
        }
        const [existing] = await tx
          .select({ id: arrangements.id })
          .from(arrangements)
          .where(
            and(
              eq(
                arrangements.id,
                create.kind === "song" ? create.defaultId : create.id,
              ),
              eq(arrangements.songId, songId),
              isNull(arrangements.deletedAt),
            ),
          );
        return existing ? 200 : 404;
      });
      return status === 404
        ? reply.code(404).send({ message: "Song not found" })
        : reply.code(status).send({ ok: true });
    },
  );
  app.post("/api/songs", async (req, reply) => {
    const data = songInput
      .extend({ folderId: folderIdInput.default(null) })
      .parse(req.body);
    if (!(await folderExists(data.folderId)))
      return reply.code(404).send({ message: "Folder not found." });
    const song = await db.transaction(async (tx) => {
      const [song] = await tx.insert(songs).values(data).returning();
      const [arr] = await tx
        .insert(arrangements)
        .values({ songId: song.id, name: "Default", musicalKey: "G" })
        .returning();
      return {
        ...song,
        arrangements: [{ ...arr, resources: [], trashedResources: [] }],
        trashedArrangements: [],
      };
    });
    return reply.code(201).send(song);
  });
  app.post("/api/songs/import-pdf", async (req, reply) => {
    await auth.requireApps(req, "songs");
    const file = await req.file({
      limits: {
        fileSize: 100 * 1024 * 1024,
        files: 1,
        fields: 1,
        fieldSize: 512 * 1024,
      },
    });
    if (!file) return reply.code(400).send({ message: "Choose a file" });
    const metadata = file.fields.metadata;
    let input: unknown;
    try {
      if (
        !Array.isArray(metadata) &&
        metadata?.type === "field" &&
        typeof metadata.value === "string"
      )
        input = JSON.parse(metadata.value);
    } catch {
      // The schema below reports malformed metadata.
    }
    const parsed = z
      .object({
        importId: id,
        song: songInput.optional(),
        songId: id.optional(),
        arrangement: arrangementInput,
        folderId: folderIdInput.default(null),
      })
      .refine(({ song, songId }) => Boolean(song) !== Boolean(songId))
      .safeParse(input);
    if (!parsed.success || file.mimetype !== "application/pdf") {
      file.file.resume();
      return reply.code(400).send({ message: "Invalid PDF import." });
    }
    const data = parsed.data;
    async function imported() {
      const [result] = await db
        .select({ songId: arrangements.songId, arrangementId: arrangements.id })
        .from(resources)
        .innerJoin(arrangements, eq(arrangements.id, resources.arrangementId))
        .where(eq(resources.id, data.importId));
      return result;
    }
    const previous = await imported();
    if (previous) {
      file.file.resume();
      return reply.code(200).send(previous);
    }
    if (!data.songId && !(await folderExists(data.folderId))) {
      file.file.resume();
      return reply.code(404).send({ message: "Folder not found." });
    }

    const storageKey = randomUUID();
    const temporary = await temporaryMediaFile();
    let bytes = 0;
    let prefix = Buffer.alloc(0);
    try {
      await pipeline(
        file.file,
        new Transform({
          transform(chunk, _encoding, callback) {
            bytes += chunk.length;
            if (prefix.length < 5)
              prefix = Buffer.concat([
                prefix,
                chunk.subarray(0, 5 - prefix.length),
              ]);
            callback(null, chunk);
          },
        }),
        createWriteStream(temporary.path, { flags: "wx" }),
      );
      if (file.file.truncated)
        throw Object.assign(new Error("File exceeds the upload size limit."), {
          statusCode: 413,
        });
      if (prefix.toString() !== "%PDF-")
        throw Object.assign(new Error("Invalid PDF import."), {
          statusCode: 400,
        });
      await storage.putFile(storageKey, temporary.path, "application/pdf");
      const result = await db.transaction(async (tx) => {
        await enforceStorageQuota(tx, bytes);
        const [song] = data.songId
          ? await tx
              .select({ id: songs.id })
              .from(songs)
              .where(and(eq(songs.id, data.songId), isNull(songs.deletedAt)))
              .for("update")
          : await tx
              .insert(songs)
              .values({ ...data.song!, folderId: data.folderId })
              .returning({ id: songs.id });
        if (!song)
          throw Object.assign(new Error("Song not found."), {
            statusCode: 404,
          });
        const [arrangement] = await tx
          .insert(arrangements)
          .values({ ...data.arrangement, songId: song.id })
          .returning({ id: arrangements.id });
        await tx.insert(resources).values({
          id: data.importId,
          arrangementId: arrangement.id,
          kind: "pdf",
          musicalKey: data.arrangement.musicalKey,
          name: file.filename.slice(0, 255),
          mime: "application/pdf",
          storageKey,
          bytes,
        });
        return { songId: song.id, arrangementId: arrangement.id };
      });
      return reply.code(201).send(result);
    } catch (error) {
      await storage.delete(storageKey).catch(() => {});
      const previous = await imported().catch(() => undefined);
      if (previous) return reply.code(200).send(previous);
      throw error;
    } finally {
      await temporary.release();
    }
  });
  app.get<{ Params: { id: string } }>(
    "/api/songs/:id/scheduling-history",
    async (req): Promise<SongSchedulingHistory> => {
      const viewer = await auth.requireApps(req, "songs");
      const songId = id.parse(req.params.id);
      const { page } = z
        .object({ page: z.coerce.number().int().positive().default(1) })
        .parse(req.query);
      return songHistory(db, viewer, songId, page);
    },
  );
  app.get<{ Params: { id: string } }>("/api/songs/:id", async (req, reply) => {
    const songId = id.parse(req.params.id);
    const [song] = await db
      .select({ ...getTableColumns(songs), folderName: songFolders.name })
      .from(songs)
      .leftJoin(songFolders, eq(songFolders.id, songs.folderId))
      .where(and(eq(songs.id, songId), isNull(songs.deletedAt)));
    if (!song) return reply.code(404).send({ message: "Song not found" });
    const rows = await db
      .select({
        arrangement: arrangements,
        albumArtVersion: arrangementArtwork.version,
      })
      .from(arrangements)
      .leftJoin(
        arrangementArtwork,
        eq(arrangementArtwork.arrangementId, arrangements.id),
      )
      .where(eq(arrangements.songId, songId))
      .orderBy(asc(arrangements.name));
    const links = await db
      .select()
      .from(libraryTags)
      .where(eq(libraryTags.songId, songId))
      .orderBy(asc(libraryTags.normalizedName));
    const arrangementIds = rows.map((row) => row.arrangement.id);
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
    const all = await Promise.all(
      rows.map(async ({ arrangement: a, albumArtVersion }) => {
        const tags: LibraryTag[] = [];
        const keyTags: Record<string, LibraryTag[]> = {};
        for (const { arrangementId, musicalKey, name, color } of links) {
          if (arrangementId !== a.id) continue;
          const tag = { name, color };
          if (musicalKey) (keyTags[musicalKey] ??= []).push(tag);
          else tags.push(tag);
        }
        const files = await db
          .select({
            id: resources.id,
            name: resources.name,
            kind: resources.kind,
            musicalKey: resources.musicalKey,
            part: resources.part,
            mime: resources.mime,
            bytes: resources.bytes,
            deletedAt: resources.deletedAt,
          })
          .from(resources)
          .where(eq(resources.arrangementId, a.id));
        return {
          ...a,
          trackTimings: timings.filter(
            (t) => t.arrangementId === a.id && t.markers.length,
          ),
          albumArtVersion,
          tags,
          keyTags,
          resources: files.filter((f) => !f.deletedAt),
          trashedResources: files.filter((f) => f.deletedAt),
        };
      }),
    );
    return {
      ...song,
      tags: links
        .filter(({ arrangementId }) => !arrangementId)
        .map(({ name, color }) => ({ name, color })),
      arrangements: all.filter((a) => !a.deletedAt),
      trashedArrangements: all.filter((a) => a.deletedAt),
    };
  });
  app.put<{ Params: { id: string } }>("/api/songs/:id", async (req, reply) => {
    const [row] = await db
      .update(songs)
      .set(songInput.parse(req.body))
      .where(
        and(eq(songs.id, id.parse(req.params.id)), isNull(songs.deletedAt)),
      )
      .returning();
    return row ?? reply.code(404).send({ message: "Song not found" });
  });
  app.post<{ Params: { id: string } }>(
    "/api/songs/:id/arrangements",
    async (req, reply) => {
      const songId = id.parse(req.params.id);
      const data = arrangementInput.parse(req.body);
      const [song] = await db
        .select({ id: songs.id })
        .from(songs)
        .where(and(eq(songs.id, songId), isNull(songs.deletedAt)));
      if (!song) return reply.code(404).send({ message: "Song not found" });
      const [row] = await db
        .insert(arrangements)
        .values({ ...data, songId })
        .returning();
      return reply.code(201).send(row);
    },
  );
  app.put<{ Params: { id: string } }>(
    "/api/arrangements/:id",
    async (req, reply) => {
      const { stemGainDbByKey, ...data } = arrangementInput.parse(req.body);
      const arrangementId = id.parse(req.params.id);
      const row = await db.transaction(async (tx) => {
        const [part] = await tx
          .select({ chart: arrangements.chart })
          .from(arrangements)
          .where(
            and(
              eq(arrangements.id, arrangementId),
              isNull(arrangements.deletedAt),
              songActive,
            ),
          )
          .for("update");
        if (!part) return;
        const [updated] = await tx
          .update(arrangements)
          .set({
            ...data,
            stemGainDbByKey: stemGainDbByKey
              ? sql`${arrangements.stemGainDbByKey} || ${JSON.stringify(stemGainDbByKey)}::jsonb`
              : undefined,
          })
          .where(eq(arrangements.id, arrangementId))
          .returning();
        await reconcileChartTimings(tx, arrangementId, part.chart, data.chart);
        return updated;
      });
      return row ?? reply.code(404).send({ message: "Arrangement not found" });
    },
  );
  app.patch<{ Params: { id: string } }>(
    "/api/arrangements/:id",
    async (req, reply) => {
      const data = arrangementInput
        .pick({ name: true })
        .strict()
        .parse(req.body);
      const [row] = await db
        .update(arrangements)
        .set(data)
        .where(
          and(
            eq(arrangements.id, id.parse(req.params.id)),
            isNull(arrangements.deletedAt),
            songActive,
          ),
        )
        .returning({ name: arrangements.name });
      return row ?? reply.code(404).send({ message: "Arrangement not found" });
    },
  );
  const artworkPath = "/api/arrangements/:id/album-art";
  app.get<{ Params: { id: string; version: string } }>(
    artworkPath + "/:version",
    async (req, reply) => {
      const [cover] = await db
        .select({ image: arrangementArtwork.image })
        .from(arrangementArtwork)
        .where(
          and(
            eq(arrangementArtwork.arrangementId, id.parse(req.params.id)),
            eq(arrangementArtwork.version, req.params.version),
          ),
        );
      if (!cover)
        return reply.code(404).send({ message: "Album art not found." });
      return reply
        .header("Cache-Control", "private, max-age=86400")
        .header("X-Content-Type-Options", "nosniff")
        .type("image/jpeg")
        .send(cover.image);
    },
  );
  app.post<{ Params: { id: string } }>(artworkPath, async (req, reply) => {
    const arrangementId = id.parse(req.params.id);
    const upload = await req.file({
      limits: { fileSize: squarePhotoLimit, files: 1, fields: 0 },
    });
    if (!upload)
      return reply
        .code(400)
        .send({ message: "Choose an image for album art." });
    let bytes: Buffer;
    try {
      bytes = await upload.toBuffer();
    } catch (error) {
      if ((error as { code?: string }).code !== "FST_REQ_FILE_TOO_LARGE")
        throw error;
      return reply
        .code(413)
        .send({ message: "Album art must be 5 MB or smaller." });
    }
    if (upload.file.truncated)
      return reply
        .code(413)
        .send({ message: "Album art must be 5 MB or smaller." });
    return saveAlbumArt(db, arrangementId, bytes);
  });
  app.delete<{ Params: { id: string } }>(artworkPath, async (req) => {
    await db
      .delete(arrangementArtwork)
      .where(eq(arrangementArtwork.arrangementId, id.parse(req.params.id)));
    return { version: null };
  });
  for (const restore of [false, true]) {
    app.route<{ Params: { id: string } }>({
      method: restore ? "POST" : "DELETE",
      url: `/api/arrangements/:id${restore ? "/restore" : ""}`,
      handler: async (req, reply) => {
        const arrangementId = id.parse(req.params.id);
        const result = await db.transaction(async (tx) => {
          const [arr] = await tx
            .select()
            .from(arrangements)
            .where(and(eq(arrangements.id, arrangementId), songActive))
            .for("update");
          if (!arr) return null;
          if (restore) {
            if (arr.deletedAt) {
              await tx
                .update(arrangements)
                .set({ deletedAt: null })
                .where(eq(arrangements.id, arrangementId));
              await tx
                .update(resources)
                .set({ deletedAt: null, trashedWithArrangement: false })
                .where(
                  and(
                    eq(resources.arrangementId, arrangementId),
                    eq(resources.trashedWithArrangement, true),
                  ),
                );
            }
          } else if (!arr.deletedAt) {
            const now = new Date();
            await tx
              .update(arrangements)
              .set({ deletedAt: now })
              .where(eq(arrangements.id, arrangementId));
            await tx
              .update(resources)
              .set({ deletedAt: now, trashedWithArrangement: true })
              .where(
                and(
                  eq(resources.arrangementId, arrangementId),
                  isNull(resources.deletedAt),
                ),
              );
          }
          return { id: arrangementId, removed: !restore };
        });
        return (
          result ?? reply.code(404).send({ message: "Arrangement not found" })
        );
      },
    });
  }
  type UploadRequest = {
    Params: { id: string };
    Querystring: { kind?: string; key?: string };
  };
  for (const owner of ["arrangements", "pads"] as const)
    app.post<UploadRequest>("/api/" + owner + "/:id/resources", (req, reply) =>
      uploadResource(owner, req, reply),
    );
  async function uploadResource(
    owner: "arrangements" | "pads",
    req: FastifyRequest<UploadRequest>,
    reply: FastifyReply,
  ) {
    const ownerId = id.parse(req.params.id);
    const pad = owner === "pads";
    if (pad) await auth.requireApps(req, "songs");
    const kind = pad ? "stem" : resourceKind.parse(req.query.kind);
    const key = pad
      ? musicalKeyInput.parse(req.query.key)
      : musicalKeyInput.optional().parse(req.query.key);
    const arr = await resourceOwner(db, pad, ownerId);
    if (!arr)
      return reply
        .code(404)
        .send({ message: pad ? "Pad not found" : "Arrangement not found" });
    // Multipart reports the filename after limits are chosen. Preserve the
    // single-stem allowance even with a smaller ZIP limit.
    const zipLimit = kind === "stem" ? await stemZipLimit(db) : 0;
    const file = await req.file({
      limits: {
        fileSize:
          kind === "stem"
            ? Math.max(audioLimit, zipLimit) + 1
            : resourceLimit(kind),
        files: 1,
        fields: 0,
      },
    });
    if (!file) return reply.code(400).send({ message: "Choose a file" });
    const mime = file.mimetype;
    const archive = kind === "stem" && isZip(file.filename);
    if (!archive && !resourceMimes(kind).includes(mime))
      return reply.code(400).send({ message: "Unsupported file type" });
    const rows = await saveResources(db, storage, {
      zipLimit,
      pad,
      ownerId,
      kind,
      key,
      mime,
      filename: file.filename,
      stream: file.file,
      get truncated() {
        return file.file.truncated;
      },
    });
    return reply.code(201).send(archive ? rows : rows[0]);
  }
  app.patch<{ Params: { id: string } }>(
    "/api/resources/:id",
    async (req, reply) => {
      await authorizePadResource(id.parse(req.params.id), req);
      const data = z
        .object({
          name: z.string().trim().min(1).max(255).optional(),
          part: stemPartInput.nullable().optional(),
        })
        .strict()
        .refine(
          (value) => value.name !== undefined || value.part !== undefined,
          "Choose a resource change",
        )
        .parse(req.body);
      if (data.part !== undefined) {
        const [resource] = await db
          .select({ kind: resources.kind, padId: resources.padId })
          .from(resources)
          .where(eq(resources.id, id.parse(req.params.id)));
        if (resource?.padId)
          return reply
            .code(400)
            .send({ message: "Pad files do not have part assignments." });
        if (resource && resource.kind !== "stem")
          return reply
            .code(400)
            .send({ message: "Only stems can be assigned a part." });
      }
      const [row] = await db
        .update(resources)
        .set(data)
        .where(
          and(
            eq(resources.id, id.parse(req.params.id)),
            isNull(resources.deletedAt),
            parentActive,
          ),
        )
        .returning({
          id: resources.id,
          name: resources.name,
          part: resources.part,
        });
      return row ?? reply.code(404).send({ message: "Resource not found" });
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/api/resources/:id",
    async (req, reply) => {
      await authorizePadResource(id.parse(req.params.id), req);
      const [row] = await db
        .update(resources)
        .set({ deletedAt: new Date(), trashedWithArrangement: false })
        .where(
          and(
            eq(resources.id, id.parse(req.params.id)),
            isNull(resources.deletedAt),
            parentActive,
          ),
        )
        .returning({ id: resources.id });
      return row
        ? { removed: true }
        : reply.code(404).send({ message: "Resource not found" });
    },
  );
  app.post<{ Params: { id: string } }>(
    "/api/resources/:id/restore",
    async (req, reply) => {
      await authorizePadResource(id.parse(req.params.id), req);
      const [row] = await db
        .update(resources)
        .set({ deletedAt: null, trashedWithArrangement: false })
        .where(and(eq(resources.id, id.parse(req.params.id)), parentActive))
        .returning({ id: resources.id });
      return row ?? reply.code(404).send({ message: "Resource not found" });
    },
  );
  app.get<{ Params: { id: string } }>(
    "/api/resources/:id",
    async (req, reply) => {
      const [row] = await db
        .select()
        .from(resources)
        .where(
          and(
            eq(resources.id, id.parse(req.params.id)),
            isNull(resources.deletedAt),
            parentActive,
          ),
        );
      if (!row) return reply.code(404).send({ message: "Resource not found" });
      if (row.padId) await auth.requireApps(req, "songs", "charts", "slides");
      const size = await storage.size(row.storageKey);
      reply.header("Accept-Ranges", "bytes");
      let start = 0,
        end = size - 1;
      if (req.headers.range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        const invalid = () =>
          reply.code(416).header("Content-Range", `bytes */${size}`).send();
        if (!match || (!match[1] && !match[2])) return invalid();
        if (match[1]) {
          start = Number(match[1]);
          end = match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
        } else {
          const suffix = Number(match[2]);
          if (!Number.isSafeInteger(suffix) || suffix <= 0) return invalid();
          start = Math.max(0, size - suffix);
        }
        if (
          !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end) ||
          start < 0 ||
          start >= size ||
          end < start
        )
          return invalid();
        reply
          .code(206)
          .header("Content-Range", `bytes ${start}-${end}/${size}`);
      }
      return reply
        .header("Content-Length", Math.max(0, end - start + 1))
        .header("Cache-Control", "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .header(
          "Content-Disposition",
          `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
        )
        .type(row.mime)
        .send(
          await storage.read(row.storageKey, size ? { start, end } : undefined),
        );
    },
  );
}

export async function songHistory(
  db: Database,
  viewer: Parameters<typeof visibleServices>[0],
  songId: string,
  page: number,
): Promise<SongSchedulingHistory> {
  const pageSize = 10;
  const rows = await db
    .select({
      id: serviceItems.id,
      serviceId: services.id,
      date: sql<string>`${services.serviceDate}::text`,
      serviceName: services.title,
      serviceType: serviceTypes.name,
      arrangement: arrangements.name,
      key: sql<string>`coalesce(${serviceItems.scheduledKey}, ${arrangements.musicalKey})`,
    })
    .from(arrangements)
    .innerJoin(songs, eq(songs.id, arrangements.songId))
    .innerJoin(serviceItems, eq(serviceItems.arrangementId, arrangements.id))
    .innerJoin(services, eq(services.id, serviceItems.serviceId))
    .leftJoin(serviceTypes, eq(serviceTypes.id, services.serviceTypeId))
    .where(
      and(
        eq(songs.id, songId),
        isNull(songs.deletedAt),
        eq(serviceItems.kind, "song"),
        eq(services.isTemplate, false),
        sql`${services.serviceDate} <= current_date`,
        visibleServices(viewer, "plans"),
      ),
    )
    .orderBy(
      desc(services.serviceDate),
      sql`${services.startTime} desc nulls last`,
      asc(services.id),
      asc(serviceItems.position),
      asc(serviceItems.id),
    )
    .limit(pageSize + 1)
    .offset((page - 1) * pageSize);
  return {
    entries: rows.slice(0, pageSize),
    hasMore: rows.length > pageSize,
  };
}

type Kind = z.infer<typeof resourceKind>;
export function resourceLimit(kind: Kind) {
  return kind === "pdf" ? 100 * 1024 * 1024 : audioLimit;
}
export function resourceMimes(kind: Kind) {
  return kind === "pdf"
    ? ["application/pdf"]
    : [
        "audio/wav",
        "audio/x-wav",
        "audio/mpeg",
        "audio/flac",
        "audio/x-flac",
        "audio/mp4",
        "audio/ogg",
      ];
}
export async function resourceOwner(
  db: Database,
  pad: boolean,
  ownerId: string,
) {
  const [arr] = pad
    ? await db.select({ id: pads.id }).from(pads).where(eq(pads.id, ownerId))
    : await db
        .select({ id: arrangements.id })
        .from(arrangements)
        .where(
          and(
            eq(arrangements.id, ownerId),
            isNull(arrangements.deletedAt),
            songActive,
          ),
        );
  return arr;
}
export async function saveResources(
  db: Database,
  storage: ReturnType<typeof createMediaStorage>,
  file: {
    pad: boolean;
    ownerId: string;
    resourceId?: string;
    kind: Kind;
    key?: z.infer<typeof musicalKeyInput>;
    mime: string;
    filename: string;
    zipLimit: number;
    stream: import("node:stream").Readable;
    truncated?: boolean;
    verifyAudio?: boolean;
    progress?: (bytes: number) => Promise<void> | undefined;
    onEntries?: (names: string[]) => Promise<void>;
    extracting?: (index: number, bytes: number) => Promise<void> | undefined;
    beforeCommit?: () => Promise<void>;
    saved?: (
      tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
      rows: { id: string; part: string | null; name: string; bytes: number }[],
    ) => Promise<void>;
  },
) {
  const { pad, ownerId, kind, key } = file;

  const archive = kind === "stem" && isZip(file.filename);
  const staged: Array<Awaited<ReturnType<typeof stageResource>>> = [];
  try {
    if (archive) {
      for await (const entry of stemFiles(file.zipLimit, file)) {
        const index = staged.length;
        staged.push(
          await stageResource(storage, {
            ...entry,
            kind,
            pad,
            verifyAudio: true,
            progress: (bytes) => file.extracting?.(index, bytes),
          }),
        );
      }
    } else staged.push(await stageResource(storage, file));
    await file.beforeCommit?.();
    const rows = await db.transaction(async (tx) => {
      await enforceStorageQuota(
        tx,
        staged.reduce((sum, r) => sum + r.bytes, 0),
      );
      const durationSeconds = staged.find(
        (r) => r.durationSeconds,
      )?.durationSeconds;
      const [arrangement] = pad
        ? []
        : await tx
            .select({
              id: arrangements.id,
              musicalKey: arrangements.musicalKey,
            })
            .from(arrangements)
            .where(
              and(
                eq(arrangements.id, ownerId),
                isNull(arrangements.deletedAt),
                songActive,
              ),
            )
            .for("update");
      if (!pad && !arrangement)
        throw Object.assign(
          new Error("Restore the arrangement before uploading resources."),
          { statusCode: 409 },
        );
      if (arrangement && durationSeconds != null)
        await tx
          .update(arrangements)
          .set({ durationSeconds })
          .where(
            and(
              eq(arrangements.id, arrangement.id),
              isNull(arrangements.durationSeconds),
            ),
          );

      const rows = await tx
        .insert(resources)
        .values(
          staged.map(({ filename, mime, bytes, storageKey }) => ({
            id: file.resourceId,
            arrangementId: arrangement?.id,
            padId: pad ? ownerId : null,
            kind,
            musicalKey: key ?? arrangement!.musicalKey,
            name: filename.slice(0, 255),
            part: !pad && kind === "stem" ? inferStemPart(filename) : null,
            storageKey,
            mime,
            bytes,
          })),
        )
        .returning({
          id: resources.id,
          part: resources.part,
          name: resources.name,
          kind: resources.kind,
          musicalKey: resources.musicalKey,
          bytes: resources.bytes,
        });
      await file.saved?.(tx, rows);
      return rows;
    });
    return rows;
  } catch (error) {
    for (const resource of staged)
      await storage.delete(resource.storageKey).catch(() => {});
    throw error;
  }
}

async function stageResource(
  storage: ReturnType<typeof createMediaStorage>,
  file: {
    kind: Kind;
    pad: boolean;
    mime: string;
    filename: string;
    stream: import("node:stream").Readable;
    truncated?: boolean;
    verifyAudio?: boolean;
    expected?: { crc32: number; uncompressedSize: number };
    progress?: (bytes: number) => Promise<void> | undefined;
  },
) {
  const { kind, pad, mime } = file;
  const storageKey = randomUUID();
  const temporary = await temporaryMediaFile();
  const path = temporary.path;
  let checksum = 0,
    bytes = 0,
    prefix = Buffer.alloc(0);
  try {
    await pipeline(
      file.stream,
      new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length;
          if (bytes > resourceLimit(kind))
            return callback(
              Object.assign(new Error("File exceeds the upload size limit."), {
                statusCode: 413,
              }),
            );
          if (file.expected) checksum = crc32(chunk, checksum);
          if (prefix.length < 5)
            prefix = Buffer.concat([
              prefix,
              chunk.subarray(0, 5 - prefix.length),
            ]);
          const pending = file.progress?.(bytes);
          if (pending) pending.then(() => callback(null, chunk), callback);
          else callback(null, chunk);
        },
      }),
      createWriteStream(path, { flags: "wx" }),
    ).catch((error) => {
      if (
        file.expected &&
        !error.statusCode &&
        (!error.code || error.code.startsWith("Z_"))
      )
        throw invalidZip();
      throw error;
    });
    if (
      file.expected &&
      (file.expected.crc32 !== checksum ||
        file.expected.uncompressedSize !== bytes)
    )
      throw invalidZip();
    if (file.truncated)
      throw Object.assign(new Error("File exceeds the upload size limit."), {
        statusCode: 413,
      });
    if (kind === "pdf" && prefix.toString() !== "%PDF-")
      throw Object.assign(new Error("Invalid PDF"), { statusCode: 400 });
    const metadata =
      kind === "pdf" || (pad && !file.verifyAudio)
        ? null
        : await parseFile(path, { duration: true, skipCovers: true }).catch(
            () => null,
          );
    if (
      file.verifyAudio &&
      kind !== "pdf" &&
      !metadata?.format.numberOfChannels
    )
      throw Object.assign(new Error("Invalid audio file."), {
        statusCode: 400,
      });
    const seconds = metadata?.format.duration;
    const durationSeconds =
      seconds && Number.isFinite(seconds) && seconds <= 14400
        ? Math.ceil(seconds)
        : null;
    await storage.putFile(storageKey, path, mime);

    return {
      storageKey,
      bytes,
      mime,
      filename: file.filename,
      durationSeconds,
    };
  } catch (error) {
    await storage.delete(storageKey).catch(() => {});
    throw error;
  } finally {
    await temporary.release();
  }
}
