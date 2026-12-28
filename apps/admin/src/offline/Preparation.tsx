import { refreshServices } from "./plans";
import {
  catalogTasks,
  preloadCatalogs,
  preloadPhotos,
  preloadArtwork,
} from "./preload";
import { nativeFiles } from "../platform/files";
import { networkType } from "./native-policy";
import {
  createContext,
  useContext,
  useState,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { useCurrentUser, useOfflineSession } from "../auth";

import { appStorage } from "../platform/preferences";

import { t as tr } from "../i18n";
import { audioCache } from "../audio/range-cache";
import { offlineChanges } from "./store";
import { planEvents } from "./plans";
import {
  emptyAssignments,
  enqueueReply,
  readAssignments,
  refreshAssignments,
  visibleAssignments,
  type Assignment,
} from "./responses";
import {
  allowAudio,
  selectUpcoming,
  preferences,
  preferenceKey,
  type Options,
} from "./upcoming";
import {
  verifyLocal,
  prepare,
  inspect,
  prune,
  type Ready,
  type Phase,
} from "./prepare";
import { retryDelay } from "./sync-state";
const Context = createContext<ReturnType<typeof useCoordinator> | null>(null);
export function usePreparation() {
  return useContext(Context)!;
}
type Job = { id: string; phase: Phase; value: number };
function network() {
  return (
    navigator as Navigator & { connection?: EventTarget & { type?: string } }
  ).connection;
}
function useCoordinator() {
  const user = useCurrentUser()!,
    id = user?.id ?? "",
    offline = useOfflineSession();
  const [options, setOptions] = useState(() => preferences(id));
  const [data, update] = useState(emptyAssignments);
  const [rows, setRows] = useState<Ready[]>([]);
  const [active, setActive] = useState<Job>();
  const [details, setDetails] = useState<Record<string, string>>({});
  const [verified, setVerified] = useState<Record<string, boolean>>({});
  const [auditPercent, showAuditPercent] = useState(0);
  const [auditing, setAuditing] = useState<string>();
  const auditController = useRef<AbortController | null>(null);
  useEffect(() => () => auditController.current?.abort(), [id]);
  const [errors, setErrors] = useState<string[]>([]);
  const [now, tick] = useState(Date.now);
  const [version, retry] = useState(0);
  const repairKey = "epsilon.offline.repairs." + id;
  const repairs = useRef(new Set<string>());
  useEffect(() => {
    try {
      const entries: unknown = JSON.parse(
        appStorage().getItem(repairKey) ?? "[]",
      );
      if (Array.isArray(entries)) {
        repairs.current = new Set(entries.filter((v) => typeof v === "string"));
        setErrors([...repairs.current]);
        setDetails(
          Object.fromEntries(
            [...repairs.current].map((key) => [key, tr("Repair pending")]),
          ),
        );
      }
    } catch {}
  }, [repairKey]);
  function rememberRepairs() {
    try {
      appStorage().setItem(repairKey, JSON.stringify([...repairs.current]));
    } catch {}
  }
  const [manual, setManual] = useState("");
  const outputs = /\/(audience|confidence)\/?$/.test(location.pathname);
  const enabled = !!id && !outputs && !user?.mustChangePassword;
  const [catalogVersion, retryCatalogs] = useState(0);
  const [catalogs, setCatalogs] = useState({
    total: 0,
    done: 0,
    status: "loading" as "loading" | "retrying" | "failed" | "ready",
  });
  const [lastCheck, setLastCheck] = useState(0);
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const grants = JSON.stringify([user?.userType, user?.appAccess]);
  useEffect(() => {
    if (!enabled || offline || !navigator.onLine) return;
    const controller = new AbortController();
    let attempt = 0;
    let jobs = catalogTasks(user, controller.signal);
    const total = jobs.length;
    let done = 0;
    setCatalogs({ total, done, status: "loading" });
    async function run() {
      jobs = await preloadCatalogs(jobs, controller.signal, () => {
        setCatalogs({ total, done: ++done, status: "loading" });
      });
      if (controller.signal.aborted) return;
      if (jobs.length && attempt < 2) {
        setCatalogs({ total, done, status: "retrying" });
        timer = window.setTimeout(run, retryDelay(attempt++));
      } else {
        setCatalogs({
          total,
          done,
          status: done === total ? "ready" : "failed",
        });
        // Optional thumbnails never delay the catalogs or their sync indicator.
        void preloadPhotos(user, controller.signal).catch(() => {});
        void preloadArtwork(user, controller.signal).catch(() => {});
      }
    }
    let timer = window.setTimeout(run, 350);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [id, grants, enabled, offline, catalogVersion]);
  const scan = useRef(() => {});
  const skipped = useRef(new Set<string>());
  const refreshed = useRef(new Map<string, { revision: number; at: number }>());
  const queue = useRef<string[]>([]);
  const [batch, start] = useState(0);
  const current = useRef<AbortController | null>(null);
  const [wake, refresh] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true,
      serial = 0,
      timer = 0;
    const reload = (immediate: boolean | Event = false) => {
      clearTimeout(timer);
      const n = ++serial;
      timer = window.setTimeout(
        () =>
          void inspect(user)
            .then((list) => {
              if (alive && serial === n) setRows(list);
            })
            .catch(() => {}),
        immediate === true ? 0 : 180,
      );
    };
    scan.current = reload;
    reload(true);
    void readAssignments(id)
      .then((a) => {
        if (alive) update(a);
      })
      .catch(() => {});
    const resume = () => {
      if (document.visibilityState === "hidden") return;
      tick(Date.now());
      reload();
      refreshed.current.clear();
      refresh((n) => n + 1);
    };
    const change = () => {
      if (
        !nativeFiles &&
        options.audio &&
        options.wifi &&
        network()?.type !== "wifi" &&
        !manual
      )
        current.current?.abort();
      resume();
    };
    const interval = setInterval(() => {
      tick(Date.now());
      if (!current.current && document.visibilityState === "visible")
        refresh((n) => n + 1);
    }, 300000);
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    network()?.addEventListener("change", change);
    planEvents.addEventListener("sync", reload);
    const events = [audioCache.changes, offlineChanges];
    for (const e of events) e.addEventListener("change", reload);
    return () => {
      planEvents.removeEventListener("sync", reload);
      alive = false;
      clearTimeout(timer);
      clearInterval(interval);
      window.removeEventListener("online", resume);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      network()?.removeEventListener("change", change);
      for (const e of events) e.removeEventListener("change", reload);
    };
  }, [id, enabled, options, manual]);
  const revisions = useRef(new Map<string, number>());
  const assignments = useMemo(() => visibleAssignments(data, now), [data, now]);
  useEffect(() => {
    if (!assignments.length) return;
    const stop = Math.min(...assignments.map((a) => Date.parse(a.endsAt)));
    const timer = window.setTimeout(
      () => tick(Date.now()),
      Math.min(2147483647, Math.max(25, stop - Date.now() + 10)),
    );
    return () => clearTimeout(timer);
  }, [assignments]);

  const failures = useRef(0);
  useEffect(() => {
    if (!enabled || offline || !navigator.onLine) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer = 0;
    setChecking(true);
    async function sync() {
      const latest = await refreshAssignments(
        id,
        AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      );
      if (signal.aborted) return;
      update(latest);
      tick(Date.now());
      if (
        !repairs.current.size &&
        !options.pins.length &&
        (!options.enabled || (options.assigned && !latest.items.length))
      ) {
        queue.current = [];
        setErrors([]);
        failures.current = 0;
        return;
      }
      const plans = await refreshServices(
        id,
        AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      );
      if (signal.aborted) return;
      const assigned = new Set(latest.items.map((a) => a.serviceId));
      failures.current = 0;
      // Foreground and reconnect events always recheck documents. During idle
      // polling, skip recently verified services unless the plan revision changed.
      const selected = selectUpcoming(plans, assigned, options);
      for (const p of plans)
        if (repairs.current.has(p.id) && !selected.some((s) => s.id === p.id))
          selected.push(p);
      const unavailable = [...repairs.current].filter(
        (key) => !selected.some((s) => s.id === key),
      );
      if (unavailable.length) {
        // Do not repeatedly retry services removed from the accessible catalog.
        for (const key of unavailable) repairs.current.delete(key);
        rememberRepairs();
        setDetails((old) => ({
          ...old,
          ...Object.fromEntries(
            unavailable.map((key) => [
              key,
              tr("This service is unavailable for repair."),
            ]),
          ),
        }));
      }
      scan.current();
      revisions.current = new Map(selected.map((p) => [p.id, p.revision]));
      setErrors((old) => [
        ...new Set([
          ...old.filter((key) => revisions.current.has(key)),
          ...unavailable,
        ]),
      ]);
      queue.current = selected
        .filter((p) => {
          const last = refreshed.current.get(p.id);
          return (
            !skipped.current.has(p.id) &&
            (!last ||
              p.revision !== last.revision ||
              Date.now() - last.at > 30 * 60000)
          );
        })
        .map((p) => p.id);
      if (!current.current && queue.current.length) start((n) => n + 1);
    }
    timer = window.setTimeout(
      () =>
        void sync()
          .then(() => {
            if (!signal.aborted) {
              setCheckFailed(false);
              setLastCheck(Date.now());
            }
          })
          .catch(() => {
            if (!signal.aborted) setCheckFailed(true);
            if (!signal.aborted)
              timer = window.setTimeout(
                () => retry((n) => n + 1),
                retryDelay(failures.current++),
              );
          })
          .finally(() => {
            if (!signal.aborted) setChecking(false);
          }),
      200,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, enabled, offline, wake, version, options]);
  useEffect(() => {
    if (!enabled || offline) {
      queue.current = [];
      refreshed.current.clear();
      setActive(undefined);
      setManual("");
      return;
    }
    if (auditController.current) return;
    if (manual)
      queue.current = [manual, ...queue.current.filter((s) => s !== manual)];
    const session = new AbortController();
    const { signal } = session;
    async function run() {
      const pdfs = new Map<string, ArrayBuffer>();
      while (queue.current.length && !signal.aborted && navigator.onLine) {
        const service = queue.current.shift()!;
        if (!manual && skipped.current.has(service)) continue;
        const job = new AbortController();
        current.current = job;
        const jobSignal = AbortSignal.any([
          signal,
          job.signal,
          AbortSignal.timeout(60 * 60000),
        ]);
        const revision = revisions.current.get(service);
        const all = manual === service;
        setErrors((old) => old.filter((x) => x !== service));
        try {
          await prepare(
            user,
            service,
            jobSignal,
            all ||
              allowAudio(
                options,
                options.audio && options.wifi
                  ? await networkType(network()?.type)
                  : undefined,
              ),
            (phase, value) => {
              if (!jobSignal.aborted)
                setActive((old) =>
                  old?.id === service &&
                  old.phase === phase &&
                  Math.floor(old.value * 100) === Math.floor(value * 100)
                    ? old
                    : { id: service, phase, value },
                );
            },
            pdfs,
            !all,
            repairs.current.has(service),
          );
          if (repairs.current.has(service) && !jobSignal.aborted) {
            const remaining = await verifyLocal(
              user,
              service,
              jobSignal,
              () => {},
            );
            if (remaining.length) throw new Error(remaining.join(" · "));
          }
          if (!jobSignal.aborted) {
            if (repairs.current.delete(service)) {
              rememberRepairs();
              setVerified((old) => ({ ...old, [service]: true }));
            }
            setDetails((old) => ({ ...old, [service]: "" }));
          }
          if (!jobSignal.aborted && revision !== undefined)
            refreshed.current.set(service, { revision, at: Date.now() });
          if (!jobSignal.aborted)
            queue.current = queue.current.filter((s) => s !== service);
        } catch (error) {
          if (!signal.aborted && !job.signal.aborted) {
            setDetails((old) => ({
              ...old,
              [service]:
                error instanceof Error && error.message
                  ? error.message
                  : tr("Some resources could not be downloaded."),
            }));
            setErrors((old) => [...new Set([...old, service])]);
          }
        } finally {
          if (current.current === job) current.current = null;
          if (!signal.aborted) {
            setActive(undefined);
            scan.current();
          }
        }
        if (
          [...pdfs.values()].reduce((sum, b) => sum + b.byteLength, 0) >
          32 * 1024 * 1024
        )
          pdfs.clear();
        if (all) {
          if (!signal.aborted) setManual("");
          break;
        }
      }
      if (!signal.aborted) void prune().catch(() => {});
    }
    void run();
    return () => {
      session.abort();
      current.current = null;
    };
  }, [id, enabled, offline, manual, batch, options]);
  function configure(patch: Partial<Options>) {
    const next = { ...options, ...patch };
    appStorage().setItem(preferenceKey(id), JSON.stringify(next));
    queue.current = [];
    setActive(undefined);
    refreshed.current.clear();
    setOptions(next);
  }
  async function reply(a: Assignment, status: "Confirmed" | "Declined") {
    const result = await enqueueReply(id, a, status);
    update(result);
    retry((n) => n + 1);
  }
  const [auditResult, setAuditResult] = useState<string[]>([]);
  async function verify(single?: string) {
    if (active || current.current || auditController.current) return;
    const targets = single
      ? [{ id: single, row: undefined }]
      : rows.map((row) => ({ id: row.id, row }));
    if (!targets.length) return;
    const controller = new AbortController();
    auditController.current = controller;
    let needsRepair = false;
    showAuditPercent(0);
    setAuditResult([]);
    try {
      for (const [index, { id: service, row }] of targets.entries()) {
        if (controller.signal.aborted) return;
        setAuditing(service);
        showAuditPercent(Math.floor((index * 100) / targets.length));
        setVerified((old) => ({ ...old, [service]: false }));
        try {
          const issues = await verifyLocal(
            user,
            service,
            controller.signal,
            (v) =>
              showAuditPercent(
                Math.floor(((index + v) * 100) / targets.length),
              ),
            row,
          );
          controller.signal.throwIfAborted();
          if (issues.length) {
            setDetails((old) => ({ ...old, [service]: issues.join(" · ") }));
            setErrors((old) => [...new Set([...old, service])]);
            repairs.current.add(service);
            rememberRepairs();
            skipped.current.delete(service);
            refreshed.current.delete(service);
            needsRepair = true;
          } else {
            if (repairs.current.delete(service)) {
              rememberRepairs();
              setErrors((old) => old.filter((k) => k !== service));
            }
            setVerified((old) => ({ ...old, [service]: true }));
          }
        } catch {
          if (!controller.signal.aborted) {
            setErrors((old) => [...new Set([...old, service])]);
            setDetails((old) => ({
              ...old,
              [service]: tr("Could not verify downloads."),
            }));
          }
        }
      }
      if (!controller.signal.aborted) setAuditResult(targets.map((t) => t.id));
    } finally {
      auditController.current = null;
      setAuditing(undefined);
      scan.current();
      if (needsRepair) retry((n) => n + 1);
      else if (queue.current.length || manual) start((n) => n + 1);
    }
  }
  function download(service: string) {
    skipped.current.delete(service);
    if (active && active.id !== service && !manual)
      queue.current.unshift(active.id);
    setManual(service);
  }
  function cancel(service: string) {
    skipped.current.add(service);
    if (repairs.current.delete(service)) rememberRepairs();
    if (active?.id === service) current.current?.abort();
    if (manual === service) setManual("");
  }
  function retryPreparation() {
    if (catalogs.status === "failed") retryCatalogs((n) => n + 1);
    if (checkFailed || errors.length) {
      for (const key of errors) {
        skipped.current.delete(key);
        refreshed.current.delete(key);
      }
      retry((n) => n + 1);
    }
  }
  return {
    details,
    verify,
    auditResult,
    cancelAudit: () => auditController.current?.abort(),
    verified,
    auditing,
    auditPercent,
    catalogs,
    checking,
    lastCheck,
    checkFailed,
    retryPreparation,
    options,
    configure,
    assignments,
    scan,
    waiting: data.pending,
    responseError: data.rejected
      ? tr(
          "An assignment changed before your response synced. Review your assignments.",
        )
      : "",
    reply,
    active,
    download,
    cancel,
    errors,
    rows,
    offline,
  };
}
export function Preparation({ children }: { children: ReactNode }) {
  const value = useCoordinator();
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
