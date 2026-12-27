import { attachBudget } from "./capacity";
import { attachStorage } from "../platform/files";
import { useEffect, useRef, useState } from "react";
import { t as tr } from "../i18n";
import {
  onOfflineRemoval,
  offlineChanged,
  offlineChanges,
  offlineServices,
} from "./store";

export function useServiceCache(
  user: string,
  service: string | undefined,
  revision: number | undefined,
  offline: boolean,
) {
  const [status, setStatus] = useState<{
    service: string;
    progress: number;
  } | null>(null);
  const [attempt, retry] = useState(0);
  const [cleared, setCleared] = useState<string>();
  useEffect(() => setCleared(undefined), [service]);
  useEffect(
    () =>
      onOfflineRemoval((row) => {
        if (row.kind === "charts" && !row.song && row.id === service) {
          worker.current?.postMessage({ user, service, cancel: true });
          setStatus(null);
          setCleared(service);
        }
      }),
    [service, user],
  );
  const worker = useRef<Worker | null>(null);
  useEffect(() => {
    const stop = () => {
      setStatus(null);
      worker.current?.terminate();
      worker.current = null;
    };
    offlineChanges.addEventListener("clear", stop);
    return () => {
      offlineChanges.removeEventListener("clear", stop);
      stop();
    };
  }, [user]);
  useEffect(() => {
    if (!service || offline || service === cleared) return;
    function refresh() {
      if (!navigator.onLine) return;
      if (!worker.current) {
        try {
          const cacheWorker = new Worker(
            new URL("./service-cache-worker.ts", import.meta.url),
            { type: "module" },
          );
          attachStorage(cacheWorker);
          attachBudget(cacheWorker, user, service);
          worker.current = cacheWorker;
          cacheWorker.onmessage = ({ data }) => {
            setStatus((old) =>
              old?.service === data.service
                ? typeof data.progress === "number"
                  ? { service: data.service, progress: data.progress }
                  : null
                : old,
            );
            if (data.saved) offlineChanged();
          };
          cacheWorker.onerror = () => {
            setStatus(null);
            cacheWorker.terminate();
            if (worker.current === cacheWorker) worker.current = null;
          };
        } catch {
          return;
        }
      }
      if (service) setStatus({ service, progress: 0 });
      worker.current.postMessage({ user, service });
    }
    refresh();
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, [user, service, revision, offline, attempt, cleared]);
  async function change(clear: boolean) {
    if (!service) return;
    if (clear) {
      if (await offlineServices.remove(user, service, true))
        throw new Error(
          tr("Reconnect to sync pending changes before clearing this service."),
        );
      setCleared(service);
      offlineChanged();
    } else {
      setCleared(undefined);
      retry((n) => n + 1);
    }
  }
  return {
    cancel() {
      worker.current?.postMessage({ user, service, cancel: true });
      setStatus(null);
    },
    change,
    cleared: !!service && service === cleared,
    progress:
      !offline && status && status.service === service ? status.progress : null,
  };
}
