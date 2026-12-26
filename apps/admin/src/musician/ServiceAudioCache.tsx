import { useAudioOptions } from "../audio/options";
import { onOfflineRemoval } from "../offline/store";
import type { SavedAudio } from "../audio/device-store";
import {
  arrangementForKey,
  arrangementTracks,
  selectTrack,
} from "./chart-music";
import { useEffect, useRef, useState } from "react";
import type { Resource, Arrangement, MusicalKey } from "@church/music-model";
import { audioCache } from "../audio/range-cache";
import { loadAudioPreferences } from "../audio/preferences";
import { useCurrentUser } from "../auth";
export const arrangementAudio = (
  arrangement: Arrangement,
  choice?: string,
  scheduledKey?: MusicalKey | null,
) =>
  selectTrack(
    arrangementTracks(arrangementForKey(arrangement, scheduledKey)),
    scheduledKey ?? arrangement.musicalKey,
    choice,
  )?.resources ?? [];
export function useTrackDownloads(
  enabled: boolean,
  pendingPads: Resource[] = [],
  practiceChart?: (signal: AbortSignal) => Promise<void>,
  app: "charts" | "slides" = "charts",
) {
  const user = useCurrentUser();
  const { slidesRoutes } = useAudioOptions();
  const controller = useRef<AbortController | null>(null);
  const [job, setJob] = useState<Resource[]>([]);
  const removedPads = useRef(new Set<string>());
  useEffect(
    () =>
      onOfflineRemoval((row) => {
        if (row.kind === "pads")
          for (const id of row.resourceIds) removedPads.current.add(id);
      }),
    [],
  );
  const attemptedPads = useRef(new Set<string>());
  const padKey = ({ id, bytes }: Resource) => id + ":" + bytes;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) controller.current?.abort();
  }, [enabled]);
  useEffect(() => () => controller.current?.abort(), []);
  async function run(
    resources: Resource[],
    arrangementIds: string[],
    clear: boolean,
    pads: Resource[] = [],
    chart?: (signal: AbortSignal) => Promise<void>,
  ) {
    if (
      (!resources.length && !pads.length) ||
      controller.current ||
      (!clear && !enabled)
    )
      return;
    if (!clear)
      for (const pad of pads) {
        removedPads.current.delete(pad.id);
        attemptedPads.current.add(padKey(pad));
      }
    setBusy(true);
    setError("");
    const abort = new AbortController();
    controller.current = abort;
    try {
      if (clear) {
        await audioCache.clear(resources);
      } else {
        setJob([
          ...new Map([...resources, ...pads].map((r) => [r.id, r])).values(),
        ]);
        setProgress(0);
        if (chart) await chart(abort.signal);
        await navigator.storage?.persist?.().catch(() => false);
        const mixes = [...new Set(arrangementIds)];
        const mixSignal = AbortSignal.any([
          abort.signal,
          AbortSignal.timeout(5000),
        ]);
        async function cacheMixes() {
          if (!user) return;
          for (
            let id = mixes.shift();
            id && !mixSignal.aborted;
            id = mixes.shift()
          )
            await loadAudioPreferences(
              user.id,
              id,
              mixSignal,
              false,
              app,
              app === "slides" ? slidesRoutes : "charts",
            ).catch(() => {});
        }
        const warmMixes = Promise.all([
          cacheMixes(),
          cacheMixes(),
          cacheMixes(),
        ]);
        await audioCache.save(
          [...resources, ...pads],
          abort.signal,
          (done, total) => setProgress(total ? done / total : 0),
        );
        await warmMixes;
      }
    } catch (e) {
      if (!abort.signal.aborted) setError((e as Error).message);
    } finally {
      // Interrupted jobs may have completed some files before aborting.
      audioCache.changes.dispatchEvent(new Event("change"));
      setBusy(false);
      setProgress(null);
      setJob([]);
      controller.current = null;
    }
  }
  useEffect(() => {
    if (!enabled) {
      attemptedPads.current.clear();
      return;
    }
    if (busy || controller.current) return;
    const wanted = new Set(pendingPads.map(padKey));
    for (const key of attemptedPads.current)
      if (!wanted.has(key)) attemptedPads.current.delete(key);
    const needed = pendingPads.filter(
      (pad) =>
        !removedPads.current.has(pad.id) &&
        !attemptedPads.current.has(padKey(pad)),
    );
    if (needed.length) void run([], [], false, needed, practiceChart);
  }, [enabled, busy, pendingPads, practiceChart]);
  return {
    busy,
    job,
    progress,
    error,
    run,
    cancel: () => controller.current?.abort(),
  };
}
export function useSavedAudio(userId: string, tracksEnabled = true) {
  const [savedAudio, setSavedAudio] = useState<SavedAudio[]>([]);
  useEffect(() => {
    if (!tracksEnabled) return;
    let active = true;
    const refresh = () => {
      void audioCache
        .status()
        .then(({ files }) => {
          if (active) setSavedAudio(files);
        })
        .catch(() => {});
    };
    refresh();
    audioCache.changes.addEventListener("change", refresh);
    return () => {
      active = false;
      audioCache.changes.removeEventListener("change", refresh);
    };
  }, [tracksEnabled, userId]);
  return savedAudio;
}
