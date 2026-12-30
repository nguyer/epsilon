import type { PeerSources } from "./peer-sources";
import { useSyncExternalStore, useEffect, useMemo, useState } from "react";
import type { DeckItem } from "@church/slides-model";
import type { Resource } from "@church/music-model";
import { selectedPads, refreshSharedPads } from "../musician/ChartPads";
import { serviceAudioSaved } from "../musician/offline-status";
import { useSavedAudio } from "../musician/ServiceAudioCache";
import type { Remote } from "./LocalControl";
import type { useSlideDownloads } from "./SlideDownloads";
import type { Readiness } from "./preflight";
import {
  downloadAudioRange,
  audioCache,
  markSharedAudio,
  audioStorageId,
} from "../audio/range-cache";
import { indexSong, indexPads, type AudioGroup } from "../audio/groups";
import type { LocalShare } from "./local-share";

import {
  musicFiles,
  musicRange,
  audioPrefix,
  type Music,
  projectMusic,
  type MusicRoom,
} from "./session-music";

const idle = () => () => {};
const zero = () => 0;
export function useMusicPreparation(
  user: string,
  items: DeckItem[] | undefined,
  downloads: ReturnType<typeof useSlideDownloads>,
  remote: Remote | null,
  active: boolean,
  requested: boolean,
  offline: boolean,
  sources?: PeerSources,
) {
  const revision = useSyncExternalStore(
    sources?.subscribe ?? idle,
    sources?.snapshot ?? zero,
  );

  const { service, error } = downloads.menu;
  const catalog = downloads.context.catalog;
  useEffect(() => {
    if (remote || offline || !requested) return;
    const abort = new AbortController();
    void refreshSharedPads(user, abort.signal).catch(() => {});
    return () => abort.abort();
  }, [user, !!remote, offline, requested]);
  const received = (remote?.room as MusicRoom | undefined)?.music;
  const music = useMemo(() => {
    if (remote) return received;
    if (!(requested || active) || !items || !catalog || !service?.resources)
      return;
    const { pads, choices } = selectedPads(user, service.pads);
    return projectMusic(items, catalog, service.resources, pads, choices);
  }, [
    !!remote,
    received,
    active,
    requested,
    items,
    user,
    catalog,
    service?.resources,
    service?.pads,
  ]);
  const peer =
    remote && !remote.presenter && !("recovered" in remote.share)
      ? remote.share
      : undefined;
  // A peer can supply a missing file, but never replace or complete a library file.
  const [local, setLocal] = useState<{ source: Music; catalog: Music }>();
  // A prepared session copy stays playable if its supplier disconnects.
  const viaPeers =
    !!sources && (sources.available || !!(local && local.source === music));
  const playback =
    remote || viaPeers
      ? local?.source === music
        ? local?.catalog
        : undefined
      : music;
  const [status, update] = useState<{
    music: typeof music;
    value: Readiness;
  }>();
  const saved = useSavedAudio(user, (!!remote || viaPeers) && active);
  useEffect(() => {
    if (!active || !music) {
      update(undefined);
      setLocal(undefined);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const report = (value: Readiness) => {
      if (!signal.aborted)
        update((prev) =>
          prev?.music === music && prev.value === value
            ? prev
            : { music, value },
        );
    };
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        let catalog = music!;
        if (remote || viaPeers) {
          const saved = (await audioCache.status()).files;
          signal.throwIfAborted();
          catalog = structuredClone(catalog);
          for (const file of musicFiles(catalog).values()) {
            if (!serviceAudioSaved([file], saved)) markSharedAudio(file);
          }
          if (remote) setLocal({ source: music!, catalog });
        }
        await prepareMusic(
          user,
          catalog,
          signal,
          report,
          peer,
          offline || (!!remote && !peer),
          sources,
        );
        if (viaPeers && !signal.aborted) setLocal({ source: music!, catalog });
      } catch {
        if (signal.aborted) return;
        report("attention");
        if (peer?.active || (!peer && !offline))
          timer = setTimeout(load, 15000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    music,
    active,
    peer,
    offline,
    user,
    !!remote,
    revision,
    sources,
    viaPeers,
  ]);
  const [waitingTooLong, setWaitingTooLong] = useState(false);
  useEffect(() => {
    setWaitingTooLong(false);
    if (!active || music) return;
    const timer = setTimeout(() => setWaitingTooLong(true), 15000);
    return () => clearTimeout(timer);
  }, [active, music, peer]);
  const progress: Readiness = !active
    ? 100
    : status && status.music === music
      ? status.value
      : error || waitingTooLong || (catalog && !music)
        ? "attention"
        : 0;
  return {
    music,
    playback,
    viaPeers,
    progress,
    available: (resources: Resource[]) => serviceAudioSaved(resources, saved),
  };
}

export async function readMusic(
  files: Map<string, Resource>,
  url: string,
  signal: AbortSignal,
  offline: boolean,
) {
  const range = musicRange(files, url);
  if (!range) return;
  const { file, start, end } = range;
  try {
    return new Blob([
      await audioCache.range(file, start, end, signal, "background", offline),
    ]);
  } catch (error) {
    if (!offline || signal.aborted) throw error;
    const session = { ...file };
    markSharedAudio(session);
    return new Blob([
      await audioCache.range(session, start, end, signal, "background", true),
    ]);
  }
}
export async function prepareMusic(
  user: string,
  music: Music,
  signal: AbortSignal,
  report: (progress: number) => void,
  peer?: LocalShare,
  offline = false,
  sources?: PeerSources,
) {
  const files = musicFiles(music);
  const groups = new Map<string, AudioGroup>();
  for (const song of Object.values(music.songs)) indexSong(groups, song);
  indexPads(groups, music.pads);
  const saved = (await audioCache.status()).files;
  signal.throwIfAborted();
  const missing = [...files.values()].filter(
    (r) => !serviceAudioSaved([r], saved),
  );
  if (!missing.length) {
    report(100);
    return;
  }
  if (!peer && offline && !sources?.available) throw Error("Audio unavailable");
  const scoped = new Map<string, AudioGroup>();
  for (const file of missing) {
    const group = groups.get(file.id);
    if (group) scoped.set(audioStorageId(file), group);
  }
  await audioCache.rememberGroups(user, scoped);
  signal.throwIfAborted();
  await audioCache.save(
    missing,
    signal,
    (done, total) => report(Math.min(99, Math.floor((done * 100) / total))),
    undefined,
    true,
    peer ||
      (sources && missing.some((file) => audioStorageId(file) !== file.id))
      ? async (file, start, end, abort) => {
          abort.throwIfAborted();
          const url = audioPrefix + file.id + "/" + start + "/" + end;
          const server =
            offline || globalThis.navigator?.onLine === false
              ? undefined
              : async () => {
                  // Preserve the isolated session cache, even for server-sourced ranges.
                  const bytes = await downloadAudioRange(
                    structuredClone(file),
                    start,
                    end,
                    AbortSignal.any([abort, AbortSignal.timeout(15000)]),
                    "background",
                  );
                  return new Blob([bytes]);
                };
          let blob: Blob | undefined;
          if (peer) {
            if (peer.internet) blob = await server?.().catch(() => undefined);
            abort.throwIfAborted();
            blob ??= await peer.request(url);
          } else blob = await sources?.request(url, undefined, server);
          abort.throwIfAborted();
          if (!blob || blob.size !== end - start + 1)
            throw Error("Missing audio block");
          return blob.arrayBuffer();
        }
      : undefined,
  );
  report(100);
}
