import { useEffect, useState } from "react";
import { catalogEvents, catalogJobs, syncCatalog } from "./catalog";

export function useCatalog(user: string, offline: boolean) {
  const [jobs, setJobs] = useState<Awaited<ReturnType<typeof catalogJobs>>>([]);
  const [upload, setUpload] = useState<{ id: string; percent: number }>();
  const [cycle, refresh] = useState(0);
  const [checked, setChecked] = useState("");
  const [running, setRunning] = useState(false);
  const [transient, setTransient] = useState(false);
  const retry = () => refresh((n) => n + 1);
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController(),
      { signal } = controller;
    async function read() {
      const next = await catalogJobs(user);
      if (!signal.aborted) setJobs(next);
      return next;
    }
    async function run() {
      setTransient(false);
      const pending = await read();
      if (signal.aborted) return;
      if (!offline && pending.length) {
        setRunning(true);
        setTransient(await syncCatalog(user, signal));
        await read();
      }
      if (!signal.aborted) setChecked(user);
    }
    const transfer = (event: Event) => setUpload((event as CustomEvent).detail);
    setUpload(undefined);
    catalogEvents.addEventListener("upload", transfer);
    const progress = () => void read().catch(() => {});
    catalogEvents.addEventListener("queued", retry);
    catalogEvents.addEventListener("progress", progress);
    void run()
      .catch(() => {
        if (!signal.aborted) setTransient(true);
      })
      .finally(() => {
        if (!signal.aborted) setRunning(false);
      });
    return () => {
      controller.abort();
      catalogEvents.removeEventListener("upload", transfer);
      catalogEvents.removeEventListener("queued", retry);
      catalogEvents.removeEventListener("progress", progress);
    };
  }, [user, offline, cycle]);
  return {
    jobs,
    upload: running ? upload : undefined,
    running,
    retry,
    transient,
    issue: jobs.some((j) => j.error),
    blocked: (...areas: (typeof jobs)[number]["area"][]) =>
      checked !== user || jobs.some((j) => areas.includes(j.area)),
  };
}
