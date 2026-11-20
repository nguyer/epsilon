import { useEffect, useRef, useState } from "react";
import type { ServiceDetail } from "@church/planning-model";
import type { Song, Resource, Arrangement } from "@church/music-model";
import { api } from "../api";
import { audioCache } from "../audio/range-cache";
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
const size = (bytes: number) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${Math.round(bytes / 1024 ** 2)} MB`;
export function ServiceAudioCache({
  service,
  nextStatus,
  visible,
}: {
  service: ServiceDetail;
  nextStatus: string;
  visible: boolean;
}) {
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [savedBytes, setSavedBytes] = useState(0),
    [progress, setProgress] = useState<{
      done: number;
      total: number;
      name: string;
    } | null>(null);
  async function refresh() {
    const status = await audioCache.status();
    setSavedBytes(status.bytes);
  }
  useEffect(() => {
    void refresh();
    return () => controller.current?.abort();
  }, []);
  useEffect(() => {
    if (visible) void refresh();
  }, [visible]);
  async function save() {
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError("");
    setMessage("Finding service audio…");
    setProgress(null);
    try {
      await navigator.storage?.persist?.().catch(() => false);
      const songs = new Map<string, Song>(),
        resources: Resource[] = [];
      for (const item of service.items.filter((item) => item.kind === "song")) {
        abort.signal.throwIfAborted();
        if (!item.songId || !item.arrangementId) continue;
        let song = songs.get(item.songId);
        if (!song) {
          song = await api<Song>(`/songs/${item.songId}`);
          songs.set(item.songId, song);
        }
        const arrangement = song.arrangements.find(
          (arrangement) => arrangement.id === item.arrangementId,
        );
        if (!arrangement)
          throw new Error(
            "A planned arrangement is unavailable. Reload the service before saving audio.",
          );
        resources.push(...arrangementAudio(arrangement));
      }
      abort.signal.throwIfAborted();
      if (!resources.length) {
        setMessage("This service has no audio to save.");
        return;
      }
      setMessage("Saving service audio…");
      await audioCache.save(resources, abort.signal, (done, total, name) =>
        setProgress({ done, total, name }),
      );
      setMessage("Service audio is saved on this device.");
    } catch (e) {
      setMessage(
        abort.signal.aborted
          ? "Saving paused. You can resume without downloading saved files again."
          : "",
      );
      if (!abort.signal.aborted) setError((e as Error).message);
    } finally {
      setBusy(false);
      controller.current = null;
      await refresh();
    }
  }
  return (
    <section className="service-audio-cache" aria-label="Device audio">
      <h3>Device audio</h3>
      <p>{size(savedBytes)} saved on this device</p>
      <div className="service-audio-actions">
        <button disabled={busy} onClick={() => void save()}>
          Save service audio
        </button>
        {busy ? (
          <button
            className="secondary"
            onClick={() => controller.current?.abort()}
          >
            Cancel
          </button>
        ) : (
          <button
            className="secondary"
            disabled={!savedBytes}
            onClick={() =>
              void (async () => {
                if (!confirm("Remove saved audio from this device?")) return;
                try {
                  await audioCache.clear();
                  setMessage("Saved audio cleared.");
                  setProgress(null);
                  await refresh();
                } catch (e) {
                  setError((e as Error).message);
                }
              })()
            }
          >
            Clear saved audio
          </button>
        )}
      </div>
      {busy && progress && (
        <>
          <progress
            max={progress.total}
            value={progress.done}
            aria-label="Saving service audio"
          />
          <p>
            {Math.round((progress.done / progress.total) * 100)}% ·{" "}
            {progress.name}
          </p>
        </>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {nextStatus && <p className="muted">{nextStatus}</p>}
      {audioCache.storageWarning && (
        <p role="status">{audioCache.storageWarning}</p>
      )}
      <p className="muted">
        Save before the service to avoid audio downloads during playback.
        Browser storage can be cleared by the device. Charts and sign-in still
        need a connection.
      </p>
    </section>
  );
}
