import type { QueueItem } from "./sync-state";
import { useState, useEffect } from "react";
import {
  pendingSongs,
  songEvents,
  syncSongs,
  discardSong,
  type Draft,
} from "./songs";
import { MergeReview } from "./MergeReview";
import { t as tr } from "../i18n";
export function useSongQueue(user: string, offline: boolean) {
  const [tick, setTick] = useState(0);
  const [queue, setQueue] = useState<Draft[]>([]);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof syncSongs>>>();
  const retry = () => setTick((n) => n + 1);
  useEffect(() => {
    if (!user) return;
    const c = new AbortController();
    const { signal } = c;
    songEvents.addEventListener("queued", retry);
    setRunning(false);
    setResult(undefined);
    void (async () => {
      const pending = await pendingSongs(user);
      if (signal.aborted) return;
      setQueue(pending);
      if (offline || !pending.length) return;
      setRunning(true);
      const outcome = await syncSongs(user, signal);
      const remaining = await pendingSongs(user);
      if (!signal.aborted) {
        setResult(outcome);
        setQueue(remaining);
      }
    })()
      .catch(() => {
        if (!signal.aborted && !offline)
          setResult({ failed: [], reviews: {}, transient: true });
      })
      .finally(() => {
        if (!signal.aborted) setRunning(false);
      });
    return () => {
      c.abort();
      songEvents.removeEventListener("queued", retry);
    };
  }, [user, offline, tick]);
  const reviews = result?.reviews ?? {};
  const items: QueueItem[] = queue.map((d) => ({
    id: d.edit.kind === "song" ? d.songId : d.edit.id,
    title: d.title,
  }));
  const conflicts = Object.values(reviews).reduce(
    (n, r) => n + r.differences.length,
    0,
  );
  const notice = queue.map((d, i) => {
    const { id, title } = items[i];
    const review = reviews[id];
    if (
      !review &&
      !result?.failed.some(
        (f) => (f.edit.kind === "song" ? f.songId : f.edit.id) === id,
      )
    )
      return null;
    return (
      <section key={id}>
        <h3>{title}</h3>
        {review ? (
          <MergeReview review={review} done={retry} />
        ) : (
          <>
            <p>
              {tr(
                "This edit could not sync. Check that the song and arrangement still exist and you have access.",
              )}
            </p>
            <button
              className="secondary"
              onClick={() => {
                const link = document.createElement("a");
                link.href = URL.createObjectURL(
                  new Blob([JSON.stringify(d, null, 2)], {
                    type: "application/json",
                  }),
                );
                link.download = title + ".json";
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 30000);
              }}
            >
              {tr("Export offline edits")}
            </button>
            <button
              className="secondary"
              onClick={() => {
                if (
                  confirm(
                    tr(
                      "Discard offline edits for {v0} and use the server copy?",
                      { v0: title },
                    ),
                  )
                )
                  void discardSong(user, d).catch(retry);
              }}
            >
              {tr("Discard offline edits")}
            </button>
          </>
        )}
      </section>
    );
  });
  return {
    items,
    running,
    retry,
    notice,
    conflicts,
    issue: !!conflicts || !!result?.failed.length,
    transient: !!result?.transient,
  };
}
