import { useAudioOptions } from "../audio/options";
import { audioCache } from "../audio/range-cache";
import { createContext, useEffect, useMemo, useState } from "react";
import type { Song, Resource } from "@church/music-model";
import {
  audioActionsFor,
  mediaUrl,
  type DeckItem,
  type SlideAudio,
} from "@church/slides-model";
import { incremental } from "../offline/delta";
import { t as tr } from "../i18n";
import { arrangementTracks } from "../musician/chart-music";
import {
  useSavedAudio,
  useTrackDownloads,
} from "../musician/ServiceAudioCache";
import { trackDownloaded } from "../musician/offline-status";
import { usePadRevision, savedPadResources } from "../musician/ChartPads";
import {
  offlinePresentations,
  type AudioCatalog,
} from "./offline-presentation";

export function playbackSources(
  item: DeckItem,
  song?: Song,
  attached?: SlideAudio,
) {
  const arrangementId =
    attached?.source === "songs" ? attached.arrangementId : item.arrangementId;
  const arrangement = song?.arrangements.find(({ id }) => id === arrangementId);
  const all = arrangement ? arrangementTracks(arrangement) : [];
  const tracks =
    attached?.source === "songs"
      ? all.filter(({ id }) => id === attached.trackId)
      : all.filter(
          ({ musicalKey }) =>
            musicalKey === (item.scheduledKey || arrangement?.musicalKey),
        );
  return { arrangement, tracks };
}
export async function mediaResource(
  id: string,
  signal: AbortSignal,
): Promise<Resource> {
  const response = await fetch(mediaUrl({ id }), { method: "HEAD", signal });
  const bytes = Number(response.headers.get("Content-Length"));
  const mime = response.headers.get("Content-Type")?.split(";")[0] ?? "";
  if (
    !response.ok ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    !mime.startsWith("audio/")
  )
    throw new Error(tr("Audio track is unavailable."));
  return { id: "media:" + id, name: id, mime, bytes, kind: "practice" };
}
type Selection = { item: string; index: number; track?: string };
export const SlideAudioContext = createContext<{
  sessionPads?: import("./session-music").Music;
  offline: boolean;
  catalog?: AudioCatalog;
  available: (resources: Resource[]) => boolean;
  select: (selection: Selection) => void;
}>({ offline: false, available: () => true, select: () => {} });
const sources = (item: DeckItem): (SlideAudio | undefined)[] =>
  item.kind === "song" ? [undefined] : audioActionsFor(item).playlist;
export function audioCatalogReady(items: DeckItem[], catalog?: AudioCatalog) {
  return items.every((item) =>
    sources(item).every((entry) => {
      if (entry?.source === "media") return !!catalog?.media[entry.id];
      const songId = entry?.songId ?? item.songId;
      if (!songId) return true;
      const song = catalog?.songs[songId];
      if (!song) return false;
      const { arrangement, tracks } = playbackSources(item, song, entry);
      return entry ? tracks.length > 0 : !item.arrangementId || !!arrangement;
    }),
  );
}
export function choices(item: DeckItem, catalog: AudioCatalog) {
  return sources(item).flatMap((entry, index) => {
    if (entry?.source === "media") {
      const file = catalog.media[entry.id];
      return file
        ? [
            {
              item: item.id,
              index,
              track: file.id,
              resources: [file],
              target: undefined,
            },
          ]
        : [];
    }
    const songId = entry?.songId ?? item.songId;
    const { arrangement, tracks } = playbackSources(
      item,
      songId ? catalog.songs[songId] : undefined,
      entry,
    );
    return tracks.map((track) => ({
      item: item.id,
      index,
      track: track.id,
      resources: track.resources,
      target: arrangement
        ? { arrangementId: arrangement.id, musicalKey: track.musicalKey }
        : undefined,
    }));
  });
}
export async function collectCatalog(
  user: string,
  items: DeckItem[],
  signal: AbortSignal,
  catalog: AudioCatalog,
  known: Record<string, Song> = {},
  previous?: AudioCatalog,
) {
  const jobs = new Map<string, () => Promise<void>>();
  for (const item of items)
    for (const entry of sources(item)) {
      if (entry?.source === "media") {
        jobs.set("media:" + entry.id, async () => {
          catalog.media[entry.id] = await mediaResource(entry.id, signal);
        });
      } else {
        const songId = entry?.songId ?? item.songId;
        if (songId)
          jobs.set(songId, async () => {
            const song =
              known[songId] ??
              (await incremental<Song>(
                "/songs/" + songId,
                previous?.songs[songId],
                signal,
              ));
            audioCache.registerSong(user, song);
            catalog.songs[songId] = {
              ...song,
              trashedArrangements: [],
              arrangements: song.arrangements.map((a) => ({
                ...a,
                trashedResources: [],
              })),
            };
          });
      }
    }
  const pending = [...jobs.values()];
  let failed = false;
  async function drain() {
    while (pending.length && !signal.aborted)
      await pending.shift()!().catch(() => {
        failed = true;
      });
  }
  await Promise.all([drain(), drain()]);
  signal.throwIfAborted();
  if (failed) throw new Error();
}
export function useSlideDownloads(
  user: string,
  id: string | undefined,
  items: DeckItem[],
  selected?: DeckItem,
  offline = false,
) {
  const audio = useAudioOptions();
  const savedAudio = useSavedAudio(user, audio.enabled);
  const downloads = useTrackDownloads(
    !!id && !offline,
    [],
    undefined,
    "slides",
  );
  const [selection, select] = useState<Selection>();
  const [result, setResult] = useState<{
    key: string;
    catalog: AudioCatalog;
    error?: string;
  }>();
  const refs = JSON.stringify(
    items.map((i) => [
      i.songId,
      i.arrangementId,
      i.scheduledKey,
      i.audioRevision,
      sources(i),
    ]),
  );
  const key = JSON.stringify([user, id, offline, refs]);
  useEffect(() => {
    if (!id) return;
    const abort = new AbortController();
    const { signal } = abort;
    const catalog: AudioCatalog = { songs: {}, media: {} };
    const serviceId = id;
    async function collect() {
      if (offline)
        return (await offlinePresentations.audio(user, serviceId)) ?? catalog;
      await collectCatalog(
        user,
        items,
        signal,
        catalog,
        {},
        await offlinePresentations.audio(user, serviceId),
      );
      await offlinePresentations.saveAudio(user, serviceId, catalog);
      return catalog;
    }
    void collect()
      .then((data) => {
        if (!signal.aborted) setResult({ key, catalog: data });
      })
      .catch(() => {
        if (!signal.aborted)
          setResult({
            key,
            catalog,
            error: tr("Could not load the audio list."),
          });
      });
    return () => abort.abort();
  }, [key]);
  const data = result?.key === key ? result : undefined;
  const catalog = data?.catalog;
  const available = (resources: Resource[]) =>
    !offline || trackDownloaded(resources, savedAudio);
  const all = useMemo(
    () => (catalog ? items.flatMap((item) => choices(item, catalog)) : []),
    [catalog, items],
  );
  const current = all.filter(
    (x) => x.item === selected?.id && available(x.resources),
  );
  const chosen =
    current.find(
      (x) =>
        x.item === selection?.item &&
        x.index === selection.index &&
        (!selection.track || x.track === selection.track),
    ) ?? current[0];
  function scope(entries: typeof all) {
    const targets = entries.flatMap((e) => (e.target ? [e.target] : []));
    return {
      resources: [
        ...new Map(
          entries.flatMap((e) => e.resources.map((r) => [r.id, r] as const)),
        ).values(),
      ],
      arrangementIds: targets.map((t) => t.arrangementId),
      pads: savedPadResources(user, targets),
    };
  }
  const revision = usePadRevision();
  const currentScope = useMemo(
    () => (chosen ? scope([chosen]) : undefined),
    [user, chosen, audio.pad, revision],
  );
  const serviceScope = useMemo(
    () => scope(all),
    [user, all, audio.pad, revision],
  );
  return {
    context: { catalog, offline, available, select },
    menu: {
      downloads,
      savedAudio,
      cacheOnly: offline,
      error: data?.error,
      track: currentScope,
      service: id
        ? {
            ...serviceScope,
            ...(!catalog || data?.error ? { resources: null } : {}),
          }
        : undefined,
    },
  };
}
