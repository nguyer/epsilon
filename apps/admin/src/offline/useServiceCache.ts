import { useEffect, useRef } from "react";
import { offlineChanged, offlineChanges } from "./store";

export function useServiceCache(
  user: string,
  service: string | undefined,
  revision: number | undefined,
  offline: boolean,
) {
  const worker = useRef<Worker | null>(null);
  useEffect(() => {
    const stop = () => {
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
    if (!service || offline) return;
    function refresh() {
      if (!navigator.onLine) return;
      if (!worker.current) {
        try {
          const cacheWorker = new Worker(
            new URL("./service-cache-worker.ts", import.meta.url),
            { type: "module" },
          );
          worker.current = cacheWorker;
          cacheWorker.onmessage = ({ data }) => {
            if (data.saved) offlineChanged();
          };
          cacheWorker.onerror = () => {
            cacheWorker.terminate();
            if (worker.current === cacheWorker) worker.current = null;
          };
        } catch {
          return;
        }
      }
      worker.current.postMessage({ user, service });
    }
    refresh();
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, [user, service, revision, offline]);
}
