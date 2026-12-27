import { useRef, useState, useEffect, useMemo } from "react";
import {
  transfers,
  recoverTransfers,
  syncTransfers,
  transferEvents,
  type Transfer,
} from "./transfers";
export function useTransfers(user: string, offline: boolean, saving: boolean) {
  const [items, setItems] = useState<Transfer[]>([]);
  const [running, setRunning] = useState(false);
  const [transient, setTransient] = useState(false);
  const run = useRef(() => {});
  const retry = () => run.current();
  useEffect(() => {
    if (!user) return;
    const c = new AbortController();
    let active = false,
      again = false;
    const read = () => {
      void transfers(user)
        .then((rows) => {
          if (!c.signal.aborted) setItems(rows);
        })
        .catch(() => {});
    };
    async function drain() {
      if (offline || saving || c.signal.aborted) return;
      if (active) {
        again = true;
        return;
      }
      active = true;
      setTransient(false);
      try {
        do {
          again = false;
          const rows = await transfers(user);
          if (c.signal.aborted || !rows.some((r) => !r.error)) break;
          setRunning(true);
          const failed = await syncTransfers(user, c.signal);
          if (failed) {
            if (!c.signal.aborted) setTransient(true);
            break;
          }
        } while (again);
      } catch {
        if (!c.signal.aborted) setTransient(true);
      } finally {
        active = false;
        if (!c.signal.aborted) setRunning(false);
      }
    }
    const change = () => {
      read();
      void drain();
    };
    run.current = change;
    setRunning(false);
    setTransient(false);
    if (offline) void recoverTransfers(user).catch(() => {});
    change();
    transferEvents.addEventListener("change", change);
    transferEvents.addEventListener("progress", read);
    window.addEventListener("focus", change);
    return () => {
      c.abort();
      run.current = () => {};
      window.removeEventListener("focus", change);
      transferEvents.removeEventListener("change", change);
      transferEvents.removeEventListener("progress", read);
    };
  }, [user, offline, saving]);
  // Progress changes should not rebuild the active audio mixer or PDF.
  const ids = items.map((t) => t.id).join(",");
  const files = useMemo(() => items, [ids]);
  return { items, files, running, retry, transient, user };
}
