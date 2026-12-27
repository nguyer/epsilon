import { MergeReview } from "../offline/MergeReview";
import type { Review } from "../offline/merge";
import { retryable, type QueueItem } from "../offline/sync-state";
import { Modal } from "./Modal";
import { lazy, Suspense } from "react";
const SlideCanvas = lazy(() =>
  import("./SlideCanvas").then((m) => ({ default: m.SlideCanvas })),
);
import type { DeckItem } from "@church/slides-model";
import { useEffect, useRef, useState } from "react";
import type { Room } from "@church/slides-model";
import { t as tr } from "../i18n";
import { offlinePresentations } from "./offline-presentation";
import {
  SlideConflict,
  reconcileDraft,
  syncDraft,
  type Pending,
} from "./slide-drafts";

type Problem = {
  transient?: boolean;
  resolution?: Review;
  pending: Pending;
  conflict: boolean;
  server?: Room;
};

function ReviewItem({ item, label }: { item?: DeckItem; label: string }) {
  const [index, setIndex] = useState(0);
  const slide = item?.slides[index];
  return (
    <section>
      <h4>{label}</h4>
      {item && slide ? (
        <>
          <select
            aria-label={label}
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
          >
            {item.slides.map((s, n) => (
              <option key={s.id} value={n}>
                {tr("Slide {v0}", { v0: n + 1 })}
              </option>
            ))}
          </select>
          <SlideCanvas {...slide} style={item.style} label={label} />
          {slide.text && <p>{slide.text}</p>}
        </>
      ) : (
        tr("No slide selected")
      )}
    </section>
  );
}
function DraftReview({
  problem,
  close,
}: {
  problem: Problem;
  close: () => void;
}) {
  const { pending, server } = problem;
  const ids = new Set(pending.draft.changes.map((c) => c.itemId));
  return (
    <Modal title={pending.room.service.title} close={close}>
      {pending.room.items
        .filter((i) => ids.has(i.id))
        .map((item) => (
          <section key={item.id}>
            <h3>{item.title}</h3>
            <div className="slide-draft-comparison">
              <ReviewItem item={item} label={tr("On this device")} />
              {server && (
                <ReviewItem
                  item={server.items.find((i) => i.id === item.id)}
                  label={tr("Server copy")}
                />
              )}
            </div>
          </section>
        ))}
    </Modal>
  );
}
export function useSlideDrafts(
  user: string,
  online: boolean,
  editing: boolean,
  read: (id: string) => Promise<Room>,
  put: (path: string, body: unknown) => Promise<unknown>,
  accept: (room: Room) => void,
) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [review, setReview] = useState<Problem>();
  const [retry, setRetry] = useState(0);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [failed, setFailed] = useState(false);
  const callbacks = useRef({ read, put, accept });
  callbacks.current = { read, put, accept };
  useEffect(() => {
    if (!online || editing) return;
    let cancelled = false;
    const api = callbacks.current;
    const sync = async () => {
      const errors: Problem[] = [];
      const entries = await offlinePresentations.pending(user);
      if (cancelled) return;
      setQueue(
        entries.map((e) => ({
          ...e.room.service,
          count: e.draft.changes.length,
        })),
      );
      setSyncing(entries.length > 0);
      for (const pending of entries) {
        if (cancelled) return;
        const id = pending.room.service.id;
        let server: Room | undefined;
        try {
          const fresh = await syncDraft(
            pending,
            async () => (server = await api.read(id)),
            api.put,
          );
          if (
            (await offlinePresentations.resolve(
              user,
              pending.draft.version,
              fresh,
            )) &&
            !cancelled
          )
            api.accept(fresh);
        } catch (error) {
          const snapshot = server;
          const resolution: Review | undefined =
            snapshot &&
            error instanceof SlideConflict &&
            error.differences.length
              ? {
                  differences: error.differences,
                  apply: (answers) =>
                    offlinePresentations.stageResolution(
                      user,
                      pending.draft.version,
                      reconcileDraft(pending, snapshot, answers),
                    ),
                }
              : undefined;
          errors.push({
            resolution,
            pending,
            transient: !(error instanceof SlideConflict) && retryable(error),
            server,
            conflict:
              error instanceof SlideConflict ||
              [404, 409].includes((error as { status?: number })?.status ?? 0),
          });
        }
      }
      if (!cancelled) {
        setQueue(
          errors.map(({ pending: e }) => ({
            ...e.room.service,
            count: e.draft.changes.length,
          })),
        );
        setFailed(false);
        setProblems(errors);
      }
    };
    void sync()
      .catch(() => {
        if (!cancelled) setFailed(true);
      })
      .finally(() => {
        if (!cancelled) setSyncing(false);
      });
    return () => {
      cancelled = true;
      setSyncing(false);
    };
  }, [user, online, editing, retry]);
  function refresh() {
    setRetry((n) => n + 1);
  }
  async function discard({ room, draft }: Pending) {
    if (
      !confirm(
        tr("Discard offline edits for {v0} and use the server copy?", {
          v0: room.service.title,
        }),
      )
    )
      return;
    setSyncing(true);
    try {
      const current = await read(room.service.id).catch(async (error) => {
        if (error?.status !== 404) throw error;
        await offlinePresentations.forgetMissing(
          user,
          room.service.id,
          draft.version,
        );
        return null;
      });
      if (!current) {
        refresh();
        return;
      }
      if (await offlinePresentations.resolve(user, draft.version, current))
        accept(current);
      refresh();
    } catch {
      setFailed(true);
      setSyncing(false);
    }
  }
  const notice =
    online && !editing && (syncing || failed || problems.length > 0) ? (
      <div className="slide-sync" role="status">
        {syncing ? (
          tr("Syncing offline slides…")
        ) : (
          <>
            {failed && tr("Could not sync offline slides.")}
            {review && (
              <Suspense>
                <DraftReview
                  problem={review}
                  close={() => setReview(undefined)}
                />
              </Suspense>
            )}
            {problems.map(({ pending, conflict, server, resolution }) => (
              <div key={pending.draft.version}>
                <span>
                  {pending.room.service.title} ·{" "}
                  {resolution
                    ? tr("Review changes")
                    : conflict
                      ? tr(
                          "Slides changed on the server. Your offline edits are still on this device.",
                        )
                      : tr("Could not sync offline slides.")}
                </span>
                {resolution && (
                  <MergeReview review={resolution} done={refresh} />
                )}
                <button
                  className="secondary"
                  onClick={() => setReview({ pending, conflict, server })}
                >
                  {tr("Review offline edits")}
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    const link = document.createElement("a");
                    link.href = URL.createObjectURL(
                      new Blob([JSON.stringify(pending, null, 2)], {
                        type: "application/json",
                      }),
                    );
                    link.download = pending.room.service.title + "-slides.json";
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
                  }}
                >
                  {tr("Export offline edits")}
                </button>
                {!resolution && (
                  <button
                    className="secondary"
                    onClick={() => void discard(pending)}
                  >
                    {tr("Discard offline edits")}
                  </button>
                )}
              </div>
            ))}
            <button className="secondary" onClick={refresh}>
              {tr("Retry")}
            </button>
          </>
        )}
      </div>
    ) : null;
  return {
    notice,
    conflicts: problems.reduce(
      (n, p) => n + (p.resolution?.differences.length ?? 0),
      0,
    ),
    queue,
    setQueue,
    refresh,
    transient: failed || problems.some((p) => p.transient),
    issue: failed || !!problems.length,
    syncing,
    blocked: (id: string) =>
      problems.some((p) => p.pending.room.service.id === id),
  };
}
