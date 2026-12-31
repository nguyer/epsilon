import { reconcileChartTimings } from "../modules/slide-timings.js";
import { randomUUID } from "node:crypto";
import {
  arrangements,
  arrangementArtwork,
  songs,
  songFolders,
  libraryTags,
  resources,
  mcpSongActivity,
  type Database,
} from "@church/database";
import {
  songInput,
  arrangementInput,
  musicalKeyInput,
  libraryTagName,
  type MusicalKey,
} from "@church/music-model";
import { z } from "zod";
import { and, eq, isNull, sql, inArray, asc } from "drizzle-orm";
import { digest } from "./management.js";
import { consumePreview, previewChanges, type Tx } from "./previews.js";
import { RequestError } from "../modules/planning.js";
import { changeLibraryTag } from "../modules/library-tags.js";

export async function songDetail(db: Pick<Database, "select">, songId: string) {
  const [song] = await db
    .select({
      id: songs.id,
      folderId: songs.folderId,
      folderName: songFolders.name,
      title: songs.title,
      author: songs.author,
      ccli: songs.ccli,
    })
    .from(songs)
    .leftJoin(songFolders, eq(songs.folderId, songFolders.id))
    .where(and(eq(songs.id, songId), isNull(songs.deletedAt)));
  if (!song) return;
  const versions = await db
    .select({
      id: arrangements.id,
      name: arrangements.name,
      key: arrangements.musicalKey,
      bpm: arrangements.bpm,
      timeSignature: arrangements.timeSignature,
      durationSeconds: arrangements.durationSeconds,
      albumArtVersion: arrangementArtwork.version,
      chartHash: sql<string>`encode(sha256(convert_to(${arrangements.chart}, 'UTF8')), 'hex')`,
      hasChart: sql<boolean>`${arrangements.chart} <> ''`,
    })
    .from(arrangements)
    .leftJoin(
      arrangementArtwork,
      eq(arrangementArtwork.arrangementId, arrangements.id),
    )
    .where(and(eq(arrangements.songId, songId), isNull(arrangements.deletedAt)))
    .orderBy(asc(arrangements.name), asc(arrangements.id));
  const files = await db
    .select({
      arrangementId: resources.arrangementId,
      name: resources.name,
      kind: resources.kind,
      key: resources.musicalKey,
      part: resources.part,
    })
    .from(resources)
    .where(
      and(
        inArray(
          resources.arrangementId,
          versions.map((a) => a.id),
        ),
        isNull(resources.deletedAt),
      ),
    )
    .orderBy(asc(resources.name), asc(resources.id));
  const tags = await db
    .select({
      arrangementId: libraryTags.arrangementId,
      name: libraryTags.name,
      color: libraryTags.color,
      key: libraryTags.musicalKey,
    })
    .from(libraryTags)
    .where(eq(libraryTags.songId, songId))
    .orderBy(
      libraryTags.normalizedName,
      libraryTags.arrangementId,
      libraryTags.musicalKey,
    );
  const result = {
    ...song,
    tags: tags.filter((t) => !t.arrangementId).map((t) => t.name),
    arrangements: versions.map(({ chartHash, ...a }) => ({
      ...a,
      tags: tags.filter((t) => t.arrangementId === a.id),
      resources: files.filter((f) => f.arrangementId === a.id),
    })),
  };
  return {
    ...result,
    version: digest(JSON.stringify([result, versions.map((v) => v.chartHash)])),
  };
}
const sf = songInput.shape,
  af = arrangementInput.shape;
const tagNames = z.array(z.string().trim().min(1).max(48)).max(30).optional();
const tags = { addTags: tagNames, removeTags: tagNames };
const arrangementPatch = z.strictObject({
  arrangementId: z
    .uuid()
    .optional()
    .describe("Omit only to add an arrangement."),
  name: af.name.optional(),
  musicalKey: musicalKeyInput.optional(),
  bpm: af.bpm.unwrap().optional(),
  durationSeconds: af.durationSeconds.unwrap().optional(),
  timeSignature: af.timeSignature.unwrap().optional(),
  chart: af.chart
    .unwrap()
    .optional()
    .describe("Full replacement ChordPro source. Omit to preserve."),
  ...tags,
  keyTags: z
    .array(z.strictObject({ musicalKey: musicalKeyInput, ...tags }))
    .max(17)
    .optional(),
});
export const songProposal = z.strictObject({
  target: z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("create_song") }),
    z.strictObject({
      action: z.literal("update_song"),
      songId: z.uuid(),
      version: z.string().length(43).describe("Copy from get_song."),
    }),
  ]),
  details: z.strictObject({
    title: sf.title.optional(),
    author: sf.author.unwrap().optional(),
    ccli: sf.ccli.unwrap().optional(),
    folderId: z
      .uuid()
      .nullable()
      .optional()
      .describe("Set null to move to the library root."),
    newFolderName: z.string().trim().min(1).max(100).optional(),
    ...tags,
  }),
  arrangements: z.array(arrangementPatch).max(30),
});
type Input = z.infer<typeof songProposal>;
const stored = songProposal.extend({
  ids: z.strictObject({
    song: z.uuid(),
    folder: z.uuid(),
    arrangements: z.array(z.uuid()),
  }),
});
const stale = "This song changed. Read it again and preview your changes.";
function reject(message: string): never {
  throw new RequestError(400, message);
}
async function tagChanges(
  tx: Tx,
  songId: string,
  patch: { addTags?: string[]; removeTags?: string[] },
  arrangementId?: string,
  musicalKey?: MusicalKey,
) {
  const used = new Set<string>();
  for (const method of ["POST", "DELETE"] as const) {
    for (const raw of (method === "POST" ? patch.addTags : patch.removeTags) ??
      []) {
      const name = libraryTagName.parse(raw);
      if (used.has(name.toLowerCase()))
        reject("Specify each tag only once per target.");
      used.add(name.toLowerCase());
      if (
        !(await changeLibraryTag(tx, songId, method, {
          name,
          target: { arrangementId, musicalKey },
        }))
      )
        reject("Tag target unavailable.");
    }
  }
}
async function executeSong(
  tx: Tx,
  input: z.infer<typeof stored>,
  canEditCharts: boolean,
) {
  const { target, ids, details, arrangements: patches } = input;
  const tagTargets = [
    details,
    ...patches,
    ...patches.flatMap((p) => p.keyTags ?? []),
  ];
  if (
    tagTargets.reduce(
      (sum, t) => sum + (t.addTags?.length ?? 0) + (t.removeTags?.length ?? 0),
      0,
    ) > 100
  )
    reject("Limit each preview to 100 tag changes.");
  const creating = target.action === "create_song";
  const songId = creating ? ids.song : target.songId;
  const { newFolderName, folderId, addTags, removeTags, ...fields } = details;
  if (folderId !== undefined && newFolderName)
    reject("Choose an existing folder or create one.");
  if (!canEditCharts && patches.some((p) => p.chart !== undefined))
    reject("Editing ChordPro requires permission to edit charts.");
  if (!creating) {
    const [row] = await tx
      .select({ id: songs.id })
      .from(songs)
      .where(and(eq(songs.id, songId), isNull(songs.deletedAt)))
      .for("update");
    if (!row) reject("Song unavailable.");
    await tx
      .select({ id: arrangements.id })
      .from(arrangements)
      .where(eq(arrangements.songId, songId))
      .orderBy(arrangements.id)
      .for("update");
  }
  const before = creating ? null : await songDetail(tx, songId);
  if (!creating && before?.version !== target.version) reject(stale);
  if (newFolderName) {
    const [folder] = await tx
      .insert(songFolders)
      .values({ id: ids.folder, name: newFolderName })
      .onConflictDoNothing()
      .returning();
    if (!folder) reject("This folder already exists. Use its folderId.");
  } else if (folderId) {
    const [folder] = await tx
      .select()
      .from(songFolders)
      .where(eq(songFolders.id, folderId))
      .for("share");
    if (!folder) reject("Folder unavailable.");
  }
  const values = { ...fields, folderId: newFolderName ? ids.folder : folderId };
  if (creating) {
    if (!fields.title) reject("Enter a song title.");
    await tx
      .insert(songs)
      .values({ ...values, title: fields.title, id: songId });
  } else if (
    Object.keys(fields).length ||
    newFolderName ||
    folderId !== undefined
  ) {
    await tx.update(songs).set(values).where(eq(songs.id, songId));
  }
  await tagChanges(tx, songId, { addTags, removeTags });
  const charts: { arrangementId: string; before: string; after: string }[] = [];
  const seen = new Set<string>();
  const operations = [target.action as string];
  if (newFolderName) operations.push("create_folder");
  if (newFolderName || folderId !== undefined) operations.push("move_song");
  if (addTags?.length || removeTags?.length) operations.push("edit_song_tags");
  for (const [i, patch] of patches.entries()) {
    const { arrangementId, keyTags, addTags, removeTags, ...data } = patch;
    const id = arrangementId ?? ids.arrangements[i];
    if (seen.has(id)) reject("Combine changes for the same arrangement.");
    seen.add(id);
    const current = arrangementId
      ? before?.arrangements.find((a) => a.id === id)
      : null;
    if (arrangementId && !current)
      reject("Choose an active arrangement of this song.");
    if (data.chart !== undefined) {
      const [old] = current
        ? await tx
            .select({ chart: arrangements.chart })
            .from(arrangements)
            .where(eq(arrangements.id, id))
            .for("update")
        : [];
      if (old) await reconcileChartTimings(tx, id, old.chart, data.chart);
      charts.push({
        arrangementId: id,
        before: old?.chart ?? "",
        after: data.chart,
      });
      operations.push("replace_chart");
    }
    if (current) {
      if (Object.keys(data).length)
        await tx
          .update(arrangements)
          .set(data)
          .where(and(eq(arrangements.id, id), eq(arrangements.songId, songId)));
      operations.push("update_arrangement");
    } else {
      const defaults =
        creating && !i ? { name: "Default", musicalKey: "G" } : {};
      const values = arrangementInput.parse({ ...defaults, ...data });
      await tx.insert(arrangements).values({ ...values, id, songId });
      operations.push("add_arrangement");
    }
    await tagChanges(tx, songId, { addTags, removeTags }, id);
    if (
      keyTags &&
      new Set(keyTags.map((t) => t.musicalKey)).size !== keyTags.length
    )
      reject("Combine tags for the same key.");
    for (const tags of keyTags ?? [])
      await tagChanges(tx, songId, tags, id, tags.musicalKey);
  }
  const after = await songDetail(tx, songId);
  if (!after || before?.version === after.version)
    reject("No changes to apply.");
  return {
    before,
    after,
    charts,
    operations,
    fingerprint: digest(JSON.stringify([before?.version, after.version])),
  };
}
export function previewSong(
  db: Database,
  grantId: string,
  input: Input,
  canEditCharts: boolean,
) {
  const patches =
    input.target.action === "create_song" && !input.arrangements.length
      ? [{}]
      : input.arrangements;
  // IDs are generated by the server and reused on apply so a preview is deterministic.
  const prepared = {
    ...input,
    arrangements: patches,
    ids: {
      song: randomUUID(),
      folder: randomUUID(),
      arrangements: patches.map(() => randomUUID()),
    },
  };
  return previewChanges(db, grantId, prepared, async (tx, changes) => {
    const outcome = await executeSong(tx, changes, canEditCharts);
    return {
      ...outcome,
      after: { ...outcome.after, chartChanges: outcome.charts },
    };
  });
}
export function applySong(
  db: Database,
  grantId: string,
  previewId: string,
  canEditCharts: boolean,
) {
  return db.transaction(
    async (tx) => {
      const { grant, preview } = await consumePreview(
        tx,
        grantId,
        previewId,
        "songsWrite",
      );
      const input = stored.parse(preview.changes);
      const { after, operations, fingerprint } = await executeSong(
        tx,
        input,
        canEditCharts && grant.permissions.includes("chartsWrite"),
      );
      if (fingerprint !== preview.fingerprint) reject(stale);
      await tx.insert(mcpSongActivity).values({
        previewId,
        userId: grant.userId,
        clientId: grant.clientId,
        application: grant.name,
        songId: after.id,
        operations,
      });
      return after;
    },
    { isolationLevel: "repeatable read" },
  );
}
