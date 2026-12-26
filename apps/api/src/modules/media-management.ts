import type { FastifyInstance } from "fastify";
import {
  mediaAssets,
  mediaFolders,
  mediaFileDeletions,
  songs,
  arrangements,
  resources,
  pads,
  serviceItems,
  slideRecords,
  type Database,
} from "@church/database";
import { and, eq, isNull, isNotNull, inArray, asc, sql } from "drizzle-orm";
import { z } from "zod";
import { createMediaStorage, FilesystemStorage } from "../storage.js";
import {
  storageUsage,
  storageSummary,
  mediaQuotaBytes,
} from "../storage-quota.js";
import type { peopleAuth } from "./people.js";
const uuid = z.string().uuid();
const name = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .refine((v) => !/[\\/\x00-\x1f]/.test(v));
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
const songActive = sql`exists(select 1 from ${songs} where ${songs.id}=${arrangements.songId} and ${songs.deletedAt} is null)`;
const parentActive = sql`(${resources.padId} is not null or exists(select 1 from ${arrangements} inner join ${songs} on ${songs.id}=${arrangements.songId} where ${arrangements.id}=${resources.arrangementId} and ${arrangements.deletedAt} is null and ${songs.deletedAt} is null))`;
const kindSchema = z.enum([
  "media",
  "folder",
  "song",
  "arrangement",
  "resource",
]);
type TrashEntry = {
  id: string;
  kind: z.infer<typeof kindSchema>;
  name: string;
  context: string;
  deletedAt: Date;
};
export async function mediaManagement(
  app: FastifyInstance,
  db: Database,
  directory: string,
  auth: ReturnType<typeof peopleAuth>,
) {
  const storage = createMediaStorage(directory);
  app.get("/api/media/storage", async (req) => {
    const actor = await auth.operator(req);
    if (actor.userType !== "Admin")
      throw fail(403, "Only Admins can view storage usage.");
    return {
      ...(await storageSummary(db)),
      quotaBytes: mediaQuotaBytes() ?? null,
    };
  });

  const manage = (req: import("fastify").FastifyRequest) =>
    auth.requireApps(req, "media");
  app.get("/api/media/capacity", async (req) => {
    await manage(req);
    const quotaBytes = mediaQuotaBytes();
    if (!quotaBytes) return { quotaBytes: null };
    return { quotaBytes, usedBytes: await storageUsage(db) };
  });
  const hasSongs = (u: { userType: string; appAccess: string[] }) =>
    u.userType === "Admin" || u.appAccess.includes("songs");
  async function trash(music: boolean): Promise<TrashEntry[]> {
    const [assets, folders] = await Promise.all([
      db.select().from(mediaAssets).where(isNotNull(mediaAssets.deletedAt)),
      db.select().from(mediaFolders).where(isNotNull(mediaFolders.deletedAt)),
    ]);
    const entries: TrashEntry[] = [
      ...assets.map((a) => ({
        id: a.id,
        kind: "media" as const,
        name: a.name,
        context: "",
        deletedAt: a.deletedAt!,
      })),
      ...folders.map((a) => ({
        id: a.id,
        kind: "folder" as const,
        name: a.name,
        context: "",
        deletedAt: a.deletedAt!,
      })),
    ];
    if (music) {
      const [ss, aa, rr, padParts] = await Promise.all([
        db.select().from(songs).where(isNotNull(songs.deletedAt)),
        db
          .select({ a: arrangements, title: songs.title })
          .from(arrangements)
          .innerJoin(songs, eq(songs.id, arrangements.songId))
          .where(
            and(isNotNull(arrangements.deletedAt), isNull(songs.deletedAt)),
          ),
        db
          .select({
            r: resources,
            title: songs.title,
            arrangement: arrangements.name,
          })
          .from(resources)
          .innerJoin(arrangements, eq(arrangements.id, resources.arrangementId))
          .innerJoin(songs, eq(songs.id, arrangements.songId))
          .where(
            and(
              isNotNull(resources.deletedAt),
              isNull(arrangements.deletedAt),
              isNull(songs.deletedAt),
            ),
          ),
        db
          .select({ r: resources, name: pads.name })
          .from(resources)
          .innerJoin(pads, eq(pads.id, resources.padId))
          .where(isNotNull(resources.deletedAt)),
      ]);
      entries.push(
        ...ss.map((s) => ({
          id: s.id,
          kind: "song" as const,
          name: s.title,
          context: "",
          deletedAt: s.deletedAt!,
        })),
        ...aa.map(({ a, title }) => ({
          id: a.id,
          kind: "arrangement" as const,
          name: a.name,
          context: title,
          deletedAt: a.deletedAt!,
        })),
        ...rr.map(({ r, title, arrangement }) => ({
          id: r.id,
          kind: "resource" as const,
          name: r.name,
          context: `${title} · ${arrangement}`,
          deletedAt: r.deletedAt!,
        })),
        ...padParts.map(({ r, name }) => ({
          id: r.id,
          kind: "resource" as const,
          name: r.name,
          context: name,
          deletedAt: r.deletedAt!,
        })),
      );
    }
    return entries.sort(
      (a, b) =>
        b.deletedAt.getTime() - a.deletedAt.getTime() ||
        a.name.localeCompare(b.name),
    );
  }
  const mediaItems = z
    .array(z.object({ id: uuid, kind: z.enum(["media", "folder"]) }).strict())
    .min(1)
    .max(1000)
    .refine(
      (items) =>
        new Set(items.map((i) => `${i.kind}:${i.id}`)).size === items.length,
    );
  for (const action of ["move", "trash"] as const)
    app.post(`/api/media/items/${action}`, async (req) => {
      await manage(req);
      const data = (
        action === "move"
          ? z.object({ items: mediaItems, folderId: uuid.nullable() }).strict()
          : z.object({ items: mediaItems }).strict()
      ).parse(req.body);
      const folderId =
        "folderId" in data ? uuid.nullable().parse(data.folderId) : null;
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
        const all = await tx
          .select()
          .from(mediaFolders)
          .where(isNull(mediaFolders.deletedAt));
        if (folderId && !all.some((f) => f.id === folderId))
          throw fail(404, "Folder not found.");
        const selectedFolders = new Set(
          data.items.filter((i) => i.kind === "folder").map((i) => i.id),
        );
        let cursor = folderId;
        const visited = new Set<string>();
        while (cursor) {
          if (selectedFolders.has(cursor) || visited.has(cursor))
            throw fail(400, "A folder cannot be moved inside itself.");
          visited.add(cursor);
          cursor = all.find((f) => f.id === cursor)?.parentId ?? null;
        }
        // Validate every row before changing any row: stale selections cannot partially move a group.
        for (const item of data.items) {
          if (item.kind === "folder") {
            if (!all.some((f) => f.id === item.id))
              throw fail(404, "Folder not found.");
            if (action === "trash") {
              const files = await tx
                .select()
                .from(mediaAssets)
                .where(
                  and(
                    eq(mediaAssets.folderId, item.id),
                    isNull(mediaAssets.deletedAt),
                  ),
                );
              if (
                all.some(
                  (f) => f.parentId === item.id && !selectedFolders.has(f.id),
                ) ||
                files.some(
                  (f) =>
                    !data.items.some(
                      (i) => i.kind === "media" && i.id === f.id,
                    ),
                )
              )
                throw fail(
                  409,
                  "Move or trash the contents before deleting this folder.",
                );
            }
          } else if (
            !(
              await tx
                .select()
                .from(mediaAssets)
                .where(
                  and(
                    eq(mediaAssets.id, item.id),
                    isNull(mediaAssets.deletedAt),
                  ),
                )
                .for("update")
            ).length
          )
            throw fail(404, "Media not found.");
        }
        const now = new Date();
        for (const item of data.items) {
          if (item.kind === "folder")
            await tx
              .update(mediaFolders)
              .set(
                action === "move" ? { parentId: folderId } : { deletedAt: now },
              )
              .where(eq(mediaFolders.id, item.id));
          else
            await tx
              .update(mediaAssets)
              .set(action === "move" ? { folderId } : { deletedAt: now })
              .where(eq(mediaAssets.id, item.id));
        }
      });
      return { updated: data.items.length };
    });
  app.get("/api/media/folders", async (req) => {
    await manage(req);
    return db
      .select()
      .from(mediaFolders)
      .where(isNull(mediaFolders.deletedAt))
      .orderBy(asc(mediaFolders.name));
  });
  app.patch<{ Params: { id: string } }>(
    "/api/media/assets/:id",
    async (req) => {
      await manage(req);
      const id = uuid.parse(req.params.id),
        data = z
          .object({
            name: name.optional(),
            folderId: uuid.nullable().optional(),
          })
          .strict()
          .refine((d) => Object.keys(d).length > 0)
          .parse(req.body);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
        if (
          data.folderId &&
          !(
            await tx
              .select()
              .from(mediaFolders)
              .where(
                and(
                  eq(mediaFolders.id, data.folderId),
                  isNull(mediaFolders.deletedAt),
                ),
              )
          ).length
        )
          throw fail(404, "Folder not found.");
        const [row] = await tx
          .update(mediaAssets)
          .set(data)
          .where(and(eq(mediaAssets.id, id), isNull(mediaAssets.deletedAt)))
          .returning();
        if (!row) throw fail(404, "Media not found.");
        return row;
      });
    },
  );
  app.patch<{ Params: { id: string } }>(
    "/api/media/folders/:id",
    async (req) => {
      await manage(req);
      const id = uuid.parse(req.params.id),
        data = z
          .object({
            name: name.max(100).optional(),
            parentId: uuid.nullable().optional(),
          })
          .strict()
          .refine((d) => Object.keys(d).length > 0)
          .parse(req.body);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
        let cursor = data.parentId;
        const visited = new Set([id]);
        while (cursor) {
          if (visited.has(cursor))
            throw fail(400, "A folder cannot be moved inside itself.");
          visited.add(cursor);
          const [parent] = await tx
            .select()
            .from(mediaFolders)
            .where(
              and(eq(mediaFolders.id, cursor), isNull(mediaFolders.deletedAt)),
            );
          if (!parent) throw fail(404, "Folder not found.");
          cursor = parent.parentId;
        }
        const [row] = await tx
          .update(mediaFolders)
          .set(data)
          .where(and(eq(mediaFolders.id, id), isNull(mediaFolders.deletedAt)))
          .returning();
        if (!row) throw fail(404, "Folder not found.");
        return row;
      });
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/api/media/assets/:id",
    async (req) => {
      await manage(req);
      const [row] = await db
        .update(mediaAssets)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(mediaAssets.id, uuid.parse(req.params.id)),
            isNull(mediaAssets.deletedAt),
          ),
        )
        .returning({ id: mediaAssets.id });
      if (!row) throw fail(404, "Media not found.");
      return row;
    },
  );
  app.delete<{ Params: { id: string } }>(
    "/api/media/folders/:id",
    async (req) => {
      await manage(req);
      const id = uuid.parse(req.params.id);
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
        const children = await tx
          .select()
          .from(mediaFolders)
          .where(
            and(eq(mediaFolders.parentId, id), isNull(mediaFolders.deletedAt)),
          );
        const files = await tx
          .select()
          .from(mediaAssets)
          .where(
            and(eq(mediaAssets.folderId, id), isNull(mediaAssets.deletedAt)),
          );
        if (children.length || files.length)
          throw fail(
            409,
            "Move or trash the contents before deleting this folder.",
          );
        const [row] = await tx
          .update(mediaFolders)
          .set({ deletedAt: new Date() })
          .where(and(eq(mediaFolders.id, id), isNull(mediaFolders.deletedAt)))
          .returning({ id: mediaFolders.id });
        if (!row) throw fail(404, "Folder not found.");
        return row;
      });
    },
  );
  app.get("/api/media/trash", async (req) => {
    const u = await manage(req);
    return {
      items: await trash(hasSongs(u)),
      pending: (await db.select().from(mediaFileDeletions)).length,
    };
  });
  app.post<{ Params: { kind: string; id: string } }>(
    "/api/media/trash/:kind/:id/restore",
    async (req) => {
      const u = await manage(req),
        kind = kindSchema.parse(req.params.kind),
        id = uuid.parse(req.params.id);
      if (!["media", "folder"].includes(kind) && !hasSongs(u))
        throw fail(403, "You do not have access to this app.");
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
        let restored = false;
        if (kind === "media" || kind === "folder") {
          const table = kind === "media" ? mediaAssets : mediaFolders;
          const [row] = await tx
            .select()
            .from(table)
            .where(and(eq(table.id, id), isNotNull(table.deletedAt)))
            .for("update");
          if (row) {
            const parentId = "folderId" in row ? row.folderId : row.parentId;
            const parent =
              parentId &&
              (
                await tx
                  .select()
                  .from(mediaFolders)
                  .where(
                    and(
                      eq(mediaFolders.id, parentId),
                      isNull(mediaFolders.deletedAt),
                    ),
                  )
              ).length;
            if (kind === "media")
              await tx
                .update(mediaAssets)
                .set({ deletedAt: null, folderId: parent ? parentId : null })
                .where(eq(mediaAssets.id, id));
            else
              await tx
                .update(mediaFolders)
                .set({ deletedAt: null, parentId: parent ? parentId : null })
                .where(eq(mediaFolders.id, id));
            restored = true;
          }
        } else if (kind === "song") {
          restored = !!(
            await tx
              .update(songs)
              .set({ deletedAt: null })
              .where(and(eq(songs.id, id), isNotNull(songs.deletedAt)))
              .returning()
          ).length;
        } else if (kind === "arrangement") {
          const [row] = await tx
            .update(arrangements)
            .set({ deletedAt: null })
            .where(
              and(
                eq(arrangements.id, id),
                isNotNull(arrangements.deletedAt),
                songActive,
              ),
            )
            .returning();
          if (row) {
            await tx
              .update(resources)
              .set({ deletedAt: null, trashedWithArrangement: false })
              .where(
                and(
                  eq(resources.arrangementId, id),
                  eq(resources.trashedWithArrangement, true),
                ),
              );
            restored = true;
          }
        } else {
          restored = !!(
            await tx
              .update(resources)
              .set({ deletedAt: null, trashedWithArrangement: false })
              .where(
                and(
                  eq(resources.id, id),
                  isNotNull(resources.deletedAt),
                  parentActive,
                ),
              )
              .returning()
          ).length;
        }
        if (!restored)
          throw fail(404, "Trash item not found. Restore its parent first.");
      });
      return { restored: true };
    },
  );
  type TrashSelection = { id: string; kind: z.infer<typeof kindSchema> }[];
  async function purge(
    req: import("fastify").FastifyRequest,
    selection?: TrashSelection,
  ) {
    const u = await manage(req);
    if (selection) {
      if (
        !hasSongs(u) &&
        selection.some((i) => !["media", "folder"].includes(i.kind))
      )
        throw fail(403, "You do not have access to this app.");
      const available = await trash(hasSongs(u));
      if (
        selection.some(
          (i) => !available.some((a) => a.kind === i.kind && a.id === i.id),
        )
      )
        throw fail(404, "Trash item not found. Restore its parent first.");
    }
    const selected = (
      kind: string,
      column: import("drizzle-orm/pg-core").AnyPgColumn,
    ) =>
      selection
        ? inArray(
            column,
            selection.filter((i) => i.kind === kind).map((i) => i.id),
          )
        : undefined;
    const blocked: string[] = [];
    let removed = 0;
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(9273421)`);
      const queue = async (keys: string[]) => {
        if (keys.length)
          await tx
            .insert(mediaFileDeletions)
            .values(keys.map((key) => ({ key })))
            .onConflictDoNothing();
      };
      // Lock the trash roots. Children belonging to a deleted parent are purged with it.
      if (hasSongs(u)) {
        const ss = await tx
          .select()
          .from(songs)
          .where(and(isNotNull(songs.deletedAt), selected("song", songs.id)))
          .for("update");
        for (const song of ss) {
          const aa = await tx
            .select()
            .from(arrangements)
            .where(eq(arrangements.songId, song.id))
            .for("update");
          const ids = aa.map((a) => a.id);
          if (
            ids.length &&
            (
              await tx
                .select()
                .from(serviceItems)
                .where(inArray(serviceItems.arrangementId, ids))
                .limit(1)
            ).length
          ) {
            blocked.push(song.title);
            continue;
          }
          const rr = ids.length
            ? await tx
                .select()
                .from(resources)
                .where(inArray(resources.arrangementId, ids))
                .for("update")
            : [];
          await queue(rr.map((r) => r.storageKey));
          for (const id of ids)
            await tx
              .delete(slideRecords)
              .where(
                sql`${slideRecords.key} = ${`song:${id}`} or ${slideRecords.key} like ${`song:${id}:type:%`}`,
              );
          await tx.delete(songs).where(eq(songs.id, song.id));
          removed++;
        }
        const aa = await tx
          .select()
          .from(arrangements)
          .where(
            and(
              isNotNull(arrangements.deletedAt),
              songActive,
              selected("arrangement", arrangements.id),
            ),
          )
          .for("update");
        for (const arr of aa) {
          if (
            (
              await tx
                .select()
                .from(serviceItems)
                .where(eq(serviceItems.arrangementId, arr.id))
                .limit(1)
            ).length
          ) {
            blocked.push(arr.name);
            continue;
          }
          const rr = await tx
            .select()
            .from(resources)
            .where(eq(resources.arrangementId, arr.id))
            .for("update");
          await queue(rr.map((r) => r.storageKey));
          await tx
            .delete(slideRecords)
            .where(
              sql`${slideRecords.key} = ${`song:${arr.id}`} or ${slideRecords.key} like ${`song:${arr.id}:type:%`}`,
            );
          await tx.delete(arrangements).where(eq(arrangements.id, arr.id));
          removed++;
        }
        const rr = await tx
          .select()
          .from(resources)
          .where(
            and(
              isNotNull(resources.deletedAt),
              parentActive,
              selected("resource", resources.id),
            ),
          )
          .for("update");
        await queue(rr.map((r) => r.storageKey));
        if (rr.length)
          await tx.delete(resources).where(
            inArray(
              resources.id,
              rr.map((r) => r.id),
            ),
          );
        removed += rr.length;
      }
      const assets = await tx
        .select()
        .from(mediaAssets)
        .where(
          and(
            isNotNull(mediaAssets.deletedAt),
            selected("media", mediaAssets.id),
          ),
        )
        .for("update");
      await queue(
        assets.flatMap((a) => [`projection/${a.id}`, `thumbnails/${a.id}.jpg`]),
      );
      if (assets.length)
        await tx.delete(mediaAssets).where(
          inArray(
            mediaAssets.id,
            assets.map((a) => a.id),
          ),
        );
      removed += assets.length;
      const folders = await tx
        .select()
        .from(mediaFolders)
        .where(
          and(
            isNotNull(mediaFolders.deletedAt),
            selected("folder", mediaFolders.id),
          ),
        )
        .for("update");
      for (const folder of folders) {
        await tx
          .update(mediaAssets)
          .set({ folderId: null })
          .where(eq(mediaAssets.folderId, folder.id));
        await tx
          .update(mediaFolders)
          .set({ parentId: null })
          .where(eq(mediaFolders.parentId, folder.id));
        await tx.delete(mediaFolders).where(eq(mediaFolders.id, folder.id));
        removed++;
      }
    });
    // A failed filesystem removal remains durable and can be retried by emptying Trash again.
    for (const entry of await db.select().from(mediaFileDeletions)) {
      if (
        !/^(?:(?:projection\/)?[0-9a-f-]{36}|thumbnails\/[0-9a-f-]{36}\.jpg)$/.test(
          entry.key,
        )
      )
        continue;
      try {
        // Thumbnails are a regenerable local cache for both storage drivers.
        if (entry.key.startsWith("thumbnails/"))
          await new FilesystemStorage(directory).delete(entry.key);
        else await storage.delete(entry.key);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") continue;
      }
      await db
        .delete(mediaFileDeletions)
        .where(eq(mediaFileDeletions.key, entry.key));
    }
    return {
      removed,
      blocked,
      pending: (await db.select().from(mediaFileDeletions)).length,
    };
  }
  app.post("/api/media/trash/empty", async (req) => {
    z.object({ confirm: z.literal(true) })
      .strict()
      .parse(req.body);
    return purge(req);
  });
  app.post("/api/media/trash/delete", async (req) => {
    const data = z
      .object({
        confirm: z.literal(true),
        items: z
          .array(z.object({ id: uuid, kind: kindSchema }).strict())
          .min(1)
          .max(1000),
      })
      .strict()
      .parse(req.body);
    return purge(req, data.items);
  });
}
