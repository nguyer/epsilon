import { useCatalog } from "./useCatalog";
import { discardCatalog } from "./catalog";
import { useTransfers } from "./useTransfers";
import { useSongQueue } from "./useSongQueue";
import { Preparation, usePreparation } from "./Preparation";
import { appStorage } from "../platform/preferences";
import { queueSummary } from "./diagnostics";
import { MergeReview } from "./MergeReview";
import type { Review } from "./merge";
import {
  createContext,
  useContext,
  type ReactNode,
  useEffect,
  useState,
  useRef,
} from "react";
import { hasAppGrant } from "../access";
import { useCurrentUser, useOfflineSession } from "../auth";
import { t as tr } from "../i18n";
import { api } from "../api";
import {
  discardCreation,
  isNewPlan,
  pendingPlans,
  replaceDraft,
  syncPlans,
} from "./plans";
import type { ServiceDetail } from "@church/planning-model";
import { Modal } from "../slides/Modal";

import { useChartQueue } from "./useChartQueue";
import type { Room } from "@church/slides-model";
import { useSlideDrafts } from "../slides/useSlideDrafts";
import { offlinePresentations } from "../slides/offline-presentation";

import { retryDelay, queueEvents, type QueueItem } from "./sync-state";

export const slideSyncEvents = new EventTarget();
type SyncInfo = {
  catalog: ReturnType<typeof useCatalog>;
  offline: boolean;
  plans: QueueItem[];
  uploads: ReturnType<typeof useTransfers>;
  songs: ReturnType<typeof useSongQueue>;
  charts: ReturnType<typeof useChartQueue>;
  autoRetry: boolean;
  slides: ReturnType<typeof useSlideDrafts>;
  setSlideEditing: (editing: boolean) => void;
  editing: boolean;
  busy: boolean;
  progress: boolean;
  planIssue: boolean;
  conflicts: number;
  review: () => void;
  retry: () => void;
};
const SyncContext = createContext<SyncInfo | null>(null);
export function useSyncStatus() {
  const info = useContext(SyncContext);
  if (!info) throw new Error("Missing sync provider");
  return info;
}

const HistoryContext = createContext(0);
export function useLastSync() {
  return useContext(HistoryContext);
}
function SyncHistory({ children }: { children: ReactNode }) {
  const id = useCurrentUser()?.id;
  const info = useSyncStatus();
  const p = usePreparation();
  const key = "epsilon.sync.last:" + id;
  const [last, setLast] = useState(() => {
    try {
      return Number(appStorage().getItem(key)) || 0;
    } catch {
      return 0;
    }
  });
  const ready =
    !!id &&
    !info.offline &&
    !!p.lastCheck &&
    p.catalogs.status === "ready" &&
    !p.checking &&
    !p.checkFailed &&
    !p.responseError &&
    !p.active &&
    !p.auditing &&
    !p.errors.length &&
    !info.autoRetry &&
    !info.busy &&
    !info.planIssue &&
    !info.slides.issue &&
    !info.songs.issue &&
    !info.charts.issue &&
    !info.catalog.issue &&
    !queueSummary(info, p).total;
  const completed = useRef(0);
  const sent = useRef(false);
  useEffect(() => {
    if (info.busy) sent.current = true;
    if (!ready || (!sent.current && completed.current === p.lastCheck)) return;
    // Let the service checks enqueue their work before declaring success.
    const timer = setTimeout(() => {
      if (!navigator.onLine) return;
      completed.current = p.lastCheck;
      sent.current = false;
      const now = Date.now();
      setLast(now);
      try {
        appStorage().setItem(key, String(now));
      } catch {}
    }, 500);
    return () => clearTimeout(timer);
  }, [ready, key, p.lastCheck, info.busy]);
  return (
    <HistoryContext.Provider value={last}>{children}</HistoryContext.Provider>
  );
}

type Props = { children: ReactNode; chartsOpen?: boolean };
export function PlanSync({ children, chartsOpen }: Props) {
  const user = useCurrentUser();
  return (
    <SyncSession key={user?.id} chartsOpen={chartsOpen}>
      <Preparation>
        <SyncHistory>{children}</SyncHistory>
      </Preparation>
    </SyncSession>
  );
}
function SyncSession({ children, chartsOpen }: Props) {
  const user = useCurrentUser(),
    offline = useOfflineSession(),
    id = user?.id,
    enabled = hasAppGrant(user, "plans");
  const catalog = useCatalog(id ?? "", offline);
  const planBlocked = catalog.blocked("people", "types");
  const [plans, setPlans] = useState<QueueItem[]>([]);
  const [progress, setProgress] = useState(false);
  const [editing, setSlideEditing] = useState(false);
  const songs = useSongQueue(
    id && hasAppGrant(user, "songs") ? id : "",
    offline,
  );
  const uploads = useTransfers(
    id && hasAppGrant(user, "songs") ? id : "",
    offline,
    songs.running,
  );
  const charts = useChartQueue(
    id && hasAppGrant(user, "charts") ? id : "",
    !offline,
    !!chartsOpen,
  );
  const [planRetry, setPlanRetry] = useState(false);
  const canSlide = hasAppGrant(user, "slides");
  const slides = useSlideDrafts(
    id ?? "",
    !!id &&
      canSlide &&
      !offline &&
      !catalog.blocked("themes", "media", "types"),
    editing,
    async (service) => {
      if (
        id &&
        enabled &&
        (await pendingPlans(id)).some((p) => p.id === service)
      )
        throw new TypeError("Waiting for service sync");
      return api<Room>(
        "/slides/services/" + service,
        "GET",
        undefined,
        AbortSignal.timeout(20000),
      );
    },
    (path, body) =>
      api("/slides" + path, "PUT", body, AbortSignal.timeout(20000)),
    (room) =>
      slideSyncEvents.dispatchEvent(new CustomEvent("sync", { detail: room })),
  );
  const setSlides = slides.setQueue;
  const slideRefresh = useRef(slides.refresh);
  slideRefresh.current = slides.refresh;
  useEffect(() => {
    if (!id) return;
    let live = true;
    const receive = (event: Event) => {
      const { user, kind, item } = (event as CustomEvent).detail;
      if (user !== id) return;
      // A local write can finish just after the reconnect scan.
      if (!offline) {
        if (kind === "plans") retry((n) => n + 1);
        else slideRefresh.current();
      }
      const update = kind === "plans" ? setPlans : setSlides;
      update((old) => [...old.filter((p) => p.id !== item.id), item]);
    };
    queueEvents.addEventListener("queued", receive);
    if (offline) {
      if (enabled)
        void pendingPlans(id)
          .then((items) => {
            if (live) setPlans(items);
          })
          .catch(() => {});
      if (canSlide)
        void offlinePresentations
          .pending(id)
          .then((entries) => {
            if (live)
              setSlides(
                entries.map((e) => ({
                  ...e.room.service,
                  count: e.draft.changes.length,
                })),
              );
          })
          .catch(() => {});
    }
    return () => {
      live = false;
      queueEvents.removeEventListener("queued", receive);
    };
  }, [id, offline, enabled, canSlide, setSlides]);
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const [failed, setFailed] = useState<ServiceDetail[]>([]);
  const [attempt, retry] = useState(0);
  const [error, setError] = useState(false);
  const [review, setReview] = useState(false);
  useEffect(() => {
    if (songs.running || planBlocked) return;
    if (!enabled || offline || !id) {
      setPlanRetry(false);
      setProgress(false);
      setFailed([]);
      setReviews({});
      setReview(false);
      setError(false);
      return;
    }
    let active = true;
    let transient = false;
    const pendingReviews: Record<string, Review> = {};
    const controller = new AbortController();
    void syncPlans(
      id,
      (path, method, body) =>
        api(
          path,
          method,
          body,
          AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        ),
      (items) => {
        if (active) {
          setPlans(items);
          setProgress(items.length > 0);
        }
      },
      () => {
        transient = true;
      },
      (service, review) => {
        pendingReviews[service] = review;
      },
    )
      .then((plans) => {
        if (active) {
          setPlanRetry(transient);
          setReviews(pendingReviews);
          setFailed(plans);
          setPlans(plans);
          setError(false);
        }
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setProgress(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [enabled, offline, id, attempt, songs.running, planBlocked]);
  const planIssue = !!failed.length || error;
  const issue =
    catalog.issue || songs.issue || planIssue || (!editing && slides.issue);
  useEffect(() => {
    if (!issue) setReview(false);
  }, [issue]);
  const refresh = () => {
    retry((n) => n + 1);
    catalog.retry();
    uploads.retry();
    songs.retry();
    slides.refresh();
    charts.retry();
  };
  const busy =
    catalog.running ||
    uploads.running ||
    songs.running ||
    progress ||
    slides.syncing ||
    charts.running;
  const autoRetry =
    !offline &&
    (catalog.transient ||
      uploads.transient ||
      songs.transient ||
      error ||
      planRetry ||
      (!editing && slides.transient) ||
      charts.transient);
  const retryWork = useRef(refresh);
  retryWork.current = () => {
    if (catalog.transient) catalog.retry();
    if (error || planRetry) retry((n) => n + 1);
    if (!editing && slides.transient) slides.refresh();
    if (songs.transient) songs.retry();
    if (uploads.transient) uploads.retry();
    if (charts.transient) charts.retry();
  };
  const failures = useRef(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!autoRetry) {
      if (!busy || offline) failures.current = 0;
      return;
    }
    if (busy) return;
    const timer = setTimeout(() => {
      failures.current++;
      retryWork.current();
      setTick((n) => n + 1);
    }, retryDelay(failures.current));
    return () => clearTimeout(timer);
  }, [busy, autoRetry, tick, offline]);
  return (
    <SyncContext.Provider
      value={{
        offline,
        plans,
        catalog,
        charts,
        songs,
        uploads,
        autoRetry,
        slides,
        editing,
        setSlideEditing,
        busy,
        progress,
        planIssue,
        conflicts:
          Object.values(reviews).reduce((n, r) => n + r.differences.length, 0) +
          slides.conflicts +
          songs.conflicts,
        review: () => setReview(true),
        retry: refresh,
      }}
    >
      {children}
      {id && !offline && review && issue && (
        <Modal title={tr("Review changes")} close={() => setReview(false)}>
          {catalog.jobs
            .filter((j) => j.error)
            .map((j) => (
              <section key={j.id}>
                <h3>{j.title}</h3>
                <p>{j.error}</p>
                <button onClick={catalog.retry}>{tr("Retry")}</button>
                <button
                  className="secondary"
                  onClick={async () => {
                    if (
                      confirm(
                        tr("Discard all pending changes in this category?"),
                      )
                    )
                      await discardCatalog(id, j.area);
                  }}
                >
                  {tr("Discard offline edits")}
                </button>
              </section>
            ))}
          {slides.notice}
          {songs.notice}
          {Object.entries(reviews).map(([key, review]) => (
            <section key={key}>
              <h3>{failed.find((p) => p.id === key)?.title}</h3>
              <MergeReview
                key={JSON.stringify(review.differences)}
                review={review}
                done={() => retry((n) => n + 1)}
              />
            </section>
          ))}
          {planIssue && (
            <>
              {(error || failed.some((p) => !reviews[p.id])) && (
                <p>
                  {tr(
                    "Your changes are saved on this device. A newer service revision or a connection problem prevented syncing.",
                  )}
                </p>
              )}
              {failed.map((plan) => (
                <details key={plan.id}>
                  <summary>{plan.title}</summary>
                  <p>
                    {plan.serviceDate} {plan.startTime} {plan.location}
                  </p>
                  <ol>
                    {plan.items.map((item) => (
                      <li key={item.id}>
                        {item.title || item.songTitle} {item.scheduledKey}{" "}
                        {item.notes}
                      </li>
                    ))}
                  </ol>
                  <button
                    className="secondary"
                    onClick={() => {
                      const link = document.createElement("a");
                      link.href = URL.createObjectURL(
                        new Blob([JSON.stringify(plan, null, 2)], {
                          type: "application/json",
                        }),
                      );
                      link.download = plan.title + ".json";
                      link.click();
                      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
                    }}
                  >
                    {tr("Export offline edits")}
                  </button>
                  {!reviews[plan.id] && (
                    <button
                      className="secondary"
                      onClick={async () => {
                        if (
                          !confirm(
                            isNewPlan(plan)
                              ? tr("Discard this offline service?")
                              : tr(
                                  "Discard offline edits for {v0} and use the server copy?",
                                  { v0: plan.title },
                                ),
                          )
                        )
                          return;
                        try {
                          if (isNewPlan(plan)) await discardCreation(id, plan);
                          else
                            await replaceDraft(
                              id,
                              plan,
                              await api<ServiceDetail>("/services/" + plan.id),
                            );
                          retry((n) => n + 1);
                        } catch {
                          setError(true);
                        }
                      }}
                    >
                      {tr("Discard offline edits")}
                    </button>
                  )}
                </details>
              ))}
              {error && (
                <p role="alert">{tr("The request could not be completed")}</p>
              )}
              <button onClick={() => retry((n) => n + 1)}>{tr("Retry")}</button>
            </>
          )}
        </Modal>
      )}
    </SyncContext.Provider>
  );
}
