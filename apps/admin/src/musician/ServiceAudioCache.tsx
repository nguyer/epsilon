import { useAudioOptions } from "../audio/options";
import { onOfflineRemoval } from "../offline/store";
import type { SavedAudio } from "../audio/device-store";
import { useConfirmation } from "../Confirmation";
import {
  arrangementForKey,
  arrangementTracks,
  selectTrack,
} from "./chart-music";
import { t as tr } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type { Resource, Arrangement, MusicalKey } from "@church/music-model";
import { audioCache, type AudioDownloadTiming } from "../audio/range-cache";
import { loadAudioPreferences } from "../audio/preferences";
import { useCurrentUser } from "../auth";
import { storageSize } from "./offline-status";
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
    [progress, setProgress] = useState<number | null>(null),
    [timing, setTiming] = useState<AudioDownloadTiming>();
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
        setTiming(undefined);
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
          setTiming,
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
    timing,
    error,
    run,
    cancel: () => controller.current?.abort(),
  };
}
export function AudioDownloadSettings({
  timing,
}: {
  timing?: AudioDownloadTiming;
}) {
  const confirmAction = useConfirmation();
  const [bytes, setBytes] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void audioCache.status().then((status) => {
        if (active) setBytes(status.bytes);
      });
    };
    refresh();
    audioCache.changes.addEventListener("change", refresh);
    return () => {
      active = false;
      audioCache.changes.removeEventListener("change", refresh);
    };
  }, []);
  return (
    <section className="audio-download-settings">
      <h2>{tr("Offline tracks")}</h2>
      <p>
        {storageSize(bytes)} {tr("used on this device")}
      </p>
      {timing && timing.receivedBytes > 0 && (
        <p className="muted">
          {tr(
            "{v0} received · Transfer {v1}s · Device storage {v2}s · Queued {v3}s",
            {
              v0: storageSize(timing.receivedBytes),
              v1: Math.round(timing.transferMs / 1000),
              v2: Math.round(timing.storageMs / 1000),
              v3: Math.round(timing.queueMs / 1000),
            },
          )}
        </p>
      )}
      <button
        type="button"
        className="secondary"
        disabled={busy || !bytes}
        onClick={async () => {
          if (
            !(await confirmAction(
              tr("Clear all downloaded tracks from this device?"),
            ))
          )
            return;
          setBusy(true);
          setError("");
          void audioCache
            .clear()
            .catch((e) => setError(e.message))
            .finally(() => setBusy(false));
        }}
      >
        {tr("Clear all downloads")}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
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
