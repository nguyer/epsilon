import { t as tr } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type { Resource, Arrangement } from "@church/music-model";
import { audioCache } from "../audio/range-cache";
import { loadAudioPreferences } from "../audio/preferences";
import { useCurrentUser } from "../auth";
import { serviceAudioSaved, storageSize } from "./offline-status";
export const arrangementAudio = (arrangement: Arrangement) => {
  const stems = arrangement.resources.filter(
    (resource) => resource.kind === "stem",
  );
  return stems.length
    ? stems
    : arrangement.resources
        .filter((resource) => resource.kind === "practice")
        .slice(0, 1);
};
export function ServiceAudioCache({
  resources,
  arrangementIds,
  enabled,
  visible,
}: {
  resources: Resource[] | null;
  arrangementIds: string[];
  enabled: boolean;
  visible: boolean;
}) {
  const user = useCurrentUser();
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false),
    [error, setError] = useState(""),
    [progress, setProgress] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void audioCache.status().then((status) => {
        if (active) setSaved(serviceAudioSaved(resources ?? [], status.files));
      });
    };
    refresh();
    audioCache.changes.addEventListener("change", refresh);
    return () => {
      active = false;
      audioCache.changes.removeEventListener("change", refresh);
    };
  }, [resources, visible]);
  useEffect(() => {
    if (!enabled) controller.current?.abort();
  }, [enabled]);
  useEffect(() => () => controller.current?.abort(), []);
  async function action() {
    if (!resources || busy) return;
    setBusy(true);
    setError("");
    const abort = new AbortController();
    controller.current = abort;
    try {
      if (saved) {
        await audioCache.clear(resources);
        setSaved(false);
      } else {
        if (!enabled) return;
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
            await loadAudioPreferences(user.id, id, mixSignal).catch(() => {});
        }
        const warmMixes = Promise.all([
          cacheMixes(),
          cacheMixes(),
          cacheMixes(),
        ]);
        await audioCache.save(resources, abort.signal, (done, total) =>
          setProgress(total ? done / total : 0),
        );
        await warmMixes;
        setSaved(true);
      }
    } catch (e) {
      if (!abort.signal.aborted) setError((e as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
      controller.current = null;
    }
  }
  return (
    <div className="charts-offline-action">
      <button
        type="button"
        className="secondary"
        disabled={busy || !resources?.length || (!enabled && !saved)}
        onClick={() => void action()}
      >
        {busy
          ? saved
            ? tr("Clearing…")
            : tr("Downloading… {v0}%", {
                v0: Math.round((progress ?? 0) * 100),
              })
          : saved
            ? tr("Clear downloaded tracks")
            : tr("Download tracks offline")}
      </button>
      {busy && (
        <button
          type="button"
          className="secondary"
          onClick={() => controller.current?.abort()}
        >
          {tr("Cancel download")}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function AudioDownloadSettings() {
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
      <button
        type="button"
        className="secondary"
        disabled={busy || !bytes}
        onClick={() => {
          if (!confirm(tr("Clear all downloaded tracks from this device?")))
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
