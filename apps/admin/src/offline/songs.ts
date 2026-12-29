import { mergeChart } from "./merge-chart";
import { incremental } from "./delta";
import { createBrowserId } from "../browser-id";
import {
  songInput,
  arrangementInput,
  type Song,
  type SongFolder,
  type SongLibraryEntry,
  type ArrangementInput,
  type SongInput,
} from "@church/music-model";
import { api, ApiError } from "../api";
import { t as tr } from "../i18n";
import { accountStore } from "./account-store";
import { exclusive, songsIndex } from "../platform/files";
import { Merge, equal, type Review, type Decision } from "./merge";
import { retryable } from "./sync-state";
type Row = SongLibraryEntry & Song;
type Edit =
  | {
      kind: "song";
      defaultId?: string;
      folderId?: string | null;
      base: SongInput;
      value: SongInput;
    }
  | {
      kind: "arrangement";
      id: string;
      base: ArrangementInput;
      value: ArrangementInput;
    };
export type Draft = {
  create?: boolean;
  songId: string;
  title: string;
  edit: Edit;
};
type Library = {
  complete?: boolean;
  practice?: Song[];
  // A list request started before a sync can finish after it.
  writtenAt?: Record<string, number>;
  rows: Record<string, Row>;
  folders: SongFolder[];
  drafts: Record<string, Draft>;
  attachments?: never;
};
const store = accountStore<Library>("epsilon-songs", songsIndex, () => ({
  rows: {},
  folders: [],
  drafts: {},
}));
export const songEvents = new EventTarget();
const key = (d: Draft) => (d.edit.kind === "song" ? d.songId : d.edit.id);
function overlay(song: Song, drafts: Library["drafts"]): Song {
  const meta = drafts[song.id]?.edit;
  const parts = [...song.arrangements];
  for (const d of Object.values(drafts)) {
    const e = d.edit;
    if (
      d.songId === song.id &&
      d.create &&
      e.kind === "arrangement" &&
      !parts.some((a) => a.id === e.id)
    )
      parts.push(localPart(song.id, e.id, e.value));
  }
  return {
    ...song,
    ...(meta?.kind === "song" ? meta.value : {}),
    arrangements: parts.map((a) => ({
      ...a,
      ...drafts[a.id]?.edit.value,
    })),
  };
}
function summarize(song: Row) {
  const times = song.arrangements.flatMap((a) =>
    a.durationSeconds == null ? [] : [a.durationSeconds],
  );
  return {
    ...song,
    shortestSeconds: times.length ? Math.min(...times) : null,
    longestSeconds: times.length ? Math.max(...times) : null,
  };
}
export async function rememberSongs(
  user: string,
  rows: Row[],
  requestedAt = Infinity,
) {
  if (rows.some((r) => !Array.isArray(r.arrangements)))
    throw new Error(tr("The request could not be completed"));
  return store(
    user,
    (a) => {
      const next = Object.fromEntries(rows.map((r) => [r.id, r]));
      for (const [id, time] of Object.entries(a.writtenAt ?? {})) {
        if (time >= requestedAt && a.rows[id]) next[id] = a.rows[id];
        else if (a.writtenAt) delete a.writtenAt[id];
      }
      for (const d of Object.values(a.drafts))
        if (a.rows[d.songId]) next[d.songId] = a.rows[d.songId];
      a.rows = next;
      a.complete = true;
      return Object.values(next).map((r) => summarize(overlayRow(r, a.drafts)));
    },
    true,
  );
}
function overlayRow(row: Row, drafts: Library["drafts"]) {
  return { ...row, ...overlay(row, drafts) };
}
export function cachedSongs(user: string) {
  return store(user, (a) =>
    Object.values(a.rows).map((r) => summarize(overlayRow(r, a.drafts))),
  );
}
export function cachedSong(user: string, id: string) {
  return store(user, (a) => {
    if (!a.rows[id])
      throw new Error(
        tr("Open Songs online to save the library on this device."),
      );
    return overlay(a.rows[id], a.drafts);
  });
}
export function rememberPractice(user: string, songs: Song[]) {
  return store(
    user,
    (a) => {
      a.practice = songs;
    },
    true,
  );
}
export function practiceSongs(user: string, fullLibrary: boolean) {
  return store(user, (a) => {
    if (!fullLibrary) return a.practice ?? [];
    const folders = new Map(a.folders.map((f) => [f.id, f.name]));
    return Object.values(a.rows).map((row) => ({
      ...overlayRow(row, a.drafts),
      folderName: row.folderId ? folders.get(row.folderId) : null,
    }));
  });
}
export async function refreshFolders(user: string, signal: AbortSignal) {
  const folders = await incremental<SongFolder[]>(
    "/songs/folders",
    await store(user, (a) => a.folders).catch(() => undefined),
    signal,
  );
  signal.throwIfAborted();
  await store(
    user,
    (a) => {
      a.folders = folders;
    },
    true,
  ).catch(() => {});
  return folders;
}
export async function refreshSongs(
  user: string,
  signal: AbortSignal,
  onCacheFailure?: () => void,
) {
  const requestedAt = Date.now();
  const rows = await incremental<Row[]>(
    "/songs?summary=true&offline=true",
    await store(user, (a) => Object.values(a.rows)).catch(() => undefined),
    signal,
  );
  signal.throwIfAborted();
  return rememberSongs(user, rows, requestedAt).catch((error) => {
    if (!onCacheFailure) throw error;
    onCacheFailure();
    return rows;
  });
}
export async function libraryFolders(
  user: string,
  offline: boolean,
  signal: AbortSignal,
) {
  if (!offline)
    try {
      return await refreshFolders(user, signal);
    } catch (e) {
      if (signal.aborted || !retryable(e)) throw e;
    }
  return store(user, (a) => a.folders);
}
export async function loadSongs(
  user: string,
  offline: boolean,
  signal: AbortSignal,
  onCacheFailure?: () => void,
) {
  if (!offline)
    try {
      return await refreshSongs(user, signal, onCacheFailure ?? (() => {}));
    } catch (e) {
      if (signal.aborted || !retryable(e)) throw e;
    }
  const rows = await cachedSongs(user);
  if (!rows.length && !(await store(user, (a) => a.complete)))
    throw new Error(
      tr("Open Songs online to save the library on this device."),
    );
  return rows;
}
function put(a: Library, song: Song) {
  (a.writtenAt ??= {})[song.id] = Date.now();
  const old: Partial<Row> = a.rows[song.id] ?? {};
  a.rows[song.id] = summarize({
    lastScheduled: null,
    lastScheduledServiceId: null,
    timesScheduled: 0,
    shortestSeconds: null,
    longestSeconds: null,
    ...old,
    ...song,
    hasPdf: song.arrangements.some((p) =>
      p.resources.some((r) => r.kind === "pdf"),
    ),
    hasTracks: song.arrangements.some((p) =>
      p.resources.some((r) => r.kind !== "pdf"),
    ),
  });
}
export async function loadSong(
  user: string,
  id: string,
  offline: boolean,
  signal?: AbortSignal,
) {
  if (!offline)
    try {
      const local = await store(user, (a) =>
        a.drafts[id]?.create && a.rows[id]
          ? overlay(a.rows[id], a.drafts)
          : null,
      ).catch(() => null);
      if (local) return local;
      const song = await api<Song>("/songs/" + id, "GET", undefined, signal);
      return await store(
        user,
        (a) => {
          put(a, song);
          return overlay(song, a.drafts);
        },
        true,
      ).catch(() => song);
    } catch (e) {
      if (signal?.aborted || !retryable(e)) throw e;
    }
  return cachedSong(user, id);
}
export function pendingSongs(user: string) {
  return store(user, (a) => Object.values(a.drafts));
}
function label(song: Song, edit: Edit) {
  return edit.kind === "song"
    ? edit.value.title
    : song.title + " · " + edit.value.name;
}
function localPart(songId: string, id: string, value: ArrangementInput) {
  return { ...value, id, songId, resources: [], trashedResources: [] };
}
function sendCreation(d: Draft, signal: AbortSignal) {
  const e = d.edit;
  return api(
    "/songs/" + d.songId + "/offline",
    "PUT",
    e.kind === "song"
      ? {
          kind: e.kind,
          defaultId: e.defaultId,
          folderId: e.folderId,
          value: e.base,
        }
      : { kind: e.kind, id: e.id, value: e.base },
    signal,
  );
}
// Keep the original creation payload immutable. Later edits are merged against
// that baseline even when the first upload succeeded but its response was lost.
async function createRecord(
  user: string,
  song: Song,
  d: Draft,
  offline: boolean,
) {
  return exclusive("song-edit-" + user, async () => {
    const parentPending =
      d.edit.kind === "arrangement" &&
      (await store(user, (a) => a.drafts[song.id]?.create));
    if (!offline && !parentPending) {
      try {
        await sendCreation(d, AbortSignal.timeout(15000));
        await store(user, (a) => put(a, song), true).catch(() => {});
        return song;
      } catch (e) {
        if (!retryable(e)) throw e;
      }
    }
    const saved = await store(
      user,
      (a) => {
        a.drafts[key(d)] = d;
        put(a, song);
        return overlay(song, a.drafts);
      },
      true,
    );
    songEvents.dispatchEvent(new Event("queued"));
    return saved;
  });
}
export function createLibrarySong(
  user: string,
  input: SongInput,
  folderId: string | null,
  offline: boolean,
) {
  const value = songInput.parse(input);
  const id = createBrowserId(),
    defaultId = createBrowserId();
  const song: Song = {
    ...value,
    id,
    folderId,
    tags: [],
    arrangements: [
      localPart(
        id,
        defaultId,
        arrangementInput.parse({
          name: "Default",
          musicalKey: "G",
          stemGainDbByKey: {},
        }),
      ),
    ],
    trashedArrangements: [],
  };
  return createRecord(
    user,
    song,
    {
      songId: id,
      title: value.title,
      create: true,
      edit: { kind: "song", defaultId, folderId, base: value, value },
    },
    offline,
  );
}
export async function createLibraryArrangement(
  user: string,
  song: Song,
  input: ArrangementInput,
  offline: boolean,
) {
  const value = arrangementInput.parse({
    ...input,
    stemGainDbByKey: input.stemGainDbByKey ?? {},
  });
  const id = createBrowserId();
  const edit: Edit = { kind: "arrangement", id, base: value, value };
  const updated = await createRecord(
    user,
    {
      ...song,
      arrangements: [...song.arrangements, localPart(song.id, id, value)],
    },
    { songId: song.id, title: label(song, edit), create: true, edit },
    offline,
  );
  return { song: updated, id };
}
export async function saveLibraryEdit(
  user: string,
  song: Song,
  partId: string | null,
  input: SongInput | Partial<ArrangementInput>,
  offline: boolean,
) {
  const part = song.arrangements.find((a) => a.id === partId);
  const edit: Edit = partId
    ? {
        kind: "arrangement",
        id: partId,
        base: arrangementInput.parse(part),
        value: arrangementInput.parse({
          ...part,
          ...input,
          stemGainDbByKey: {
            ...part?.stemGainDbByKey,
            ...(input as ArrangementInput).stemGainDbByKey,
          },
        }),
      }
    : {
        kind: "song",
        base: songInput.parse(song),
        value: songInput.parse(input),
      };
  const d: Draft = { songId: song.id, title: label(song, edit), edit };
  const k = key(d);
  return exclusive("song-edit-" + user, async () => {
    const pending = await store(
      user,
      (a) => a.drafts[k] || a.drafts[song.id]?.create,
    ).catch((e) => {
      if (offline) throw e;
      return undefined;
    });
    if (!offline && !pending) {
      try {
        await api(
          "/songs/" + song.id + "/offline",
          "PATCH",
          edit,
          AbortSignal.timeout(15000),
        );
        const saved = overlay(song, { [k]: d });
        await store(
          user,
          (a) => {
            put(a, saved);
          },
          true,
        ).catch(() => {});
        return saved;
      } catch (e) {
        if (!retryable(e) && !(e instanceof ApiError && e.status === 409))
          throw e;
      }
    }
    const result = await store(
      user,
      (a) => {
        const previous = a.drafts[k];
        if (previous) {
          if (!equal(previous.edit.value, edit.base))
            throw new Error(tr("Review changes"));
          edit.base = previous.edit.base;
          if (previous.create) {
            d.create = true;
            if (previous.edit.kind === "song" && edit.kind === "song") {
              edit.defaultId = previous.edit.defaultId;
              edit.folderId = previous.edit.folderId;
            }
          }
        }
        if (!a.rows[song.id]) put(a, song);
        a.drafts[k] = d;
        return overlay(song, a.drafts);
      },
      true,
    );
    songEvents.dispatchEvent(new Event("queued"));
    return result;
  });
}

export async function discardSong(user: string, d: Draft) {
  await exclusive("song-edit-" + user, () =>
    store(
      user,
      (a) => {
        if (!equal(a.drafts[key(d)], d)) throw new Error(tr("Review changes"));
        delete a.drafts[key(d)];
        if (d.create && d.edit.kind === "arrangement" && a.rows[d.songId]) {
          const id = d.edit.id;
          a.rows[d.songId].arrangements = a.rows[d.songId].arrangements.filter(
            (p) => p.id !== id,
          );
        }
        if (!Object.values(a.drafts).some((other) => other.songId === d.songId))
          delete a.rows[d.songId];
      },
      true,
    ),
  );
  songEvents.dispatchEvent(new Event("queued"));
}
function reconcile(d: Draft, server: Song, answers?: Decision[]) {
  const m = new Merge(answers),
    e = d.edit;
  let next: Edit;
  if (e.kind === "song") {
    const base = songInput.parse(server);
    next = {
      kind: "song",
      base,
      value: m.fields("", e.base, e.value, base, {
        title: tr("Title"),
        author: tr("Author"),
        ccli: tr("CCLI number"),
        lyrics: tr("Lyrics"),
      }),
    };
  } else {
    const part = server.arrangements.find((a) => a.id === e.id);
    if (!part) throw new ApiError(tr("Arrangement not found"), 404);
    const base = arrangementInput.parse(part);
    // A successful line merge resolves just the chart. Keep the original
    // snapshots for every other field and for the server revision check.
    const chart = mergeChart(e.base.chart, base.chart, e.value.chart);
    const merged = chart !== undefined && chart.length <= 100000;
    next = {
      kind: "arrangement",
      id: e.id,
      base,
      value: m.fields(
        "",
        merged ? { ...e.base, chart: base.chart } : e.base,
        merged ? { ...e.value, chart } : e.value,
        base,
        {
          name: tr("Name"),
          musicalKey: tr("Key"),
          durationSeconds: tr("Duration"),
          chart: tr("ChordPro"),
          timeSignature: tr("Time signature"),
          bpm: tr("BPM"),
          stemGainDbByKey: tr("Playback level adjustment (dB)"),
        },
      ),
    };
  }
  return { next, differences: m.differences };
}
export async function syncSongs(user: string, signal: AbortSignal) {
  const reviews: Record<string, Review> = {};
  const failed: Draft[] = [];
  let transient = false;
  const pending = await pendingSongs(user);
  const blocked = new Set<string>();
  // Resolve parent creations before uploading any dependent arrangements.
  for (const d of pending.sort(
    (a, b) => Number(b.edit.kind === "song") - Number(a.edit.kind === "song"),
  )) {
    if (blocked.has(d.songId)) continue;
    signal.throwIfAborted();
    const k = key(d);
    try {
      if (d.create)
        await exclusive("song-edit-" + user, async () => {
          if (!equal(await store(user, (a) => a.drafts[k]), d))
            throw new Error(tr("Review changes"));
          await sendCreation(
            d,
            AbortSignal.any([signal, AbortSignal.timeout(15000)]),
          );
        });
      const server = await api<Song>(
        "/songs/" + d.songId,
        "GET",
        undefined,
        AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      );
      const apply = async (answers: Decision[]) =>
        exclusive("song-edit-" + user, async () => {
          const { next } = reconcile(d, server, answers);
          if (!equal(await store(user, (a) => a.drafts[k]), d))
            throw new Error(tr("Review changes"));
          if (!equal(next.base, next.value))
            await api(
              "/songs/" + d.songId + "/offline",
              "PATCH",
              next,
              AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            );
          const saved = overlay(server, { [k]: { ...d, edit: next } });
          const current = await store(
            user,
            (a) => {
              if (!equal(a.drafts[k], d)) throw new Error(tr("Review changes"));
              delete a.drafts[k];
              put(a, saved);
              return overlay(saved, a.drafts);
            },
            true,
          );
          songEvents.dispatchEvent(
            new CustomEvent("synced", { detail: current }),
          );
        });
      const { differences } = reconcile(d, server);
      if (differences.length) reviews[k] = { differences, apply };
      else await apply([]);
    } catch (error) {
      signal.throwIfAborted();
      if (d.create && d.edit.kind === "song") blocked.add(d.songId);
      if (
        retryable(error) ||
        (error instanceof ApiError && error.status === 409)
      )
        transient = true;
      else failed.push(d);
    }
  }
  return { reviews, failed, transient };
}
