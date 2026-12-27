import { retryable } from "../offline/sync-state";
import { appStorage } from "../platform/preferences";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  chartArrangementChoicesById,
  type ChartArrangementChoices,
} from "@church/music-model";
import { api, ApiError } from "../api";

type Choices = Record<string, ChartArrangementChoices>;
type SavedChoices = { saved: Choices; pending: Choices };
const path = "/chart-preferences/arrangements";
const fields = ["document", "track"] as const;

function read(key: string): SavedChoices {
  try {
    const value = JSON.parse(appStorage().getItem(key) ?? "null");
    return {
      saved: chartArrangementChoicesById.parse(value?.saved ?? {}),
      pending: chartArrangementChoicesById.parse(value?.pending ?? {}),
    };
  } catch {
    return { saved: {}, pending: {} };
  }
}

async function publish(
  current: { current: SavedChoices },
  update: (next: SavedChoices) => void,
  active: () => boolean,
) {
  let failed: "temporary" | "blocked" | undefined;
  for (const [id, choices] of Object.entries(current.current.pending)) {
    for (const field of fields) {
      if (!active()) return;
      const value = choices[field];
      if (value === undefined) continue;
      let accepted = true;
      try {
        await api(
          path + "/" + id,
          "PATCH",
          { [field]: value },
          AbortSignal.timeout(5000),
        );
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) {
          if (retryable(error)) failed = "temporary";
          else failed ??= "blocked";
          continue;
        }
        accepted = false;
      }
      if (!active()) return;
      const { saved, pending } = current.current;
      const remaining = { ...pending[id] };
      if (remaining[field] === value) delete remaining[field];
      const edits = { ...pending };
      if (Object.keys(remaining).length) edits[id] = remaining;
      else delete edits[id];
      update({
        saved: accepted
          ? { ...saved, [id]: { ...saved[id], [field]: value } }
          : saved,
        pending: edits,
      });
    }
  }
  return failed;
}
export async function sendPendingChoices(userId: string) {
  const key = "epsilon.charts.arrangement-choices:" + userId;
  const current = { current: read(key) };
  const issue = await publish(
    current,
    (value) => {
      current.current = value;
      appStorage().setItem(key, JSON.stringify(value));
    },
    () => true,
  );
  if (issue === "temporary") throw new Error();
  return issue;
}
export function useArrangementChoices(
  userId: string,
  offline: boolean,
  active: boolean,
) {
  const key = "epsilon.charts.arrangement-choices:" + userId;
  const [data, setData] = useState(() => read(key));
  const [ready, setReady] = useState(offline);
  const [syncing, setSyncing] = useState(false);
  const [failure, setFailure] = useState<"temporary" | "blocked">();
  const current = useRef(data);
  const mounted = useRef(false);
  const online = useRef(!offline);
  online.current = !offline;
  const syncState = useRef({ running: false, repeat: false, refresh: false });
  function update(value: SavedChoices) {
    current.current = value;
    setData(value);
    try {
      appStorage().setItem(key, JSON.stringify(value));
    } catch {
      // Keep using in-memory preferences even when browser storage is full.
    }
  }
  async function sync(refresh = false) {
    const state = syncState.current;
    state.refresh ||= refresh;
    if (!mounted.current || !online.current) return;
    if (state.running) {
      state.repeat = true;
      return;
    }
    state.running = true;
    setSyncing(true);
    try {
      let failed: "temporary" | "blocked" | undefined;
      do {
        state.repeat = false;
        if (state.refresh) {
          state.refresh = false;
          const latest = await api<unknown>(
            path,
            "GET",
            undefined,
            AbortSignal.timeout(5000),
          )
            .then((value) => chartArrangementChoicesById.parse(value))
            .catch(() => undefined);
          if (!mounted.current) return;
          if (latest) update({ ...current.current, saved: latest });
          setReady(true);
        }
        const issue = await publish(
          current,
          update,
          () => mounted.current && online.current,
        );
        if (issue) failed = issue;
      } while (state.repeat && online.current);
      if (mounted.current) setFailure(failed);
    } finally {
      if (mounted.current) setSyncing(false);
      state.running = false;
      if (mounted.current) setReady(true);
    }
  }
  useEffect(() => {
    mounted.current = true;
    function retryPending() {
      if (Object.keys(current.current.pending).length) void sync();
    }
    window.addEventListener("focus", retryPending);
    return () => {
      mounted.current = false;
      window.removeEventListener("focus", retryPending);
    };
  }, [userId]);
  useEffect(() => {
    if (!offline && (active || Object.keys(current.current.pending).length))
      void sync(active);
  }, [offline, userId, active]);
  const choices = useMemo(() => {
    const merged = { ...data.saved };
    for (const [id, patch] of Object.entries(data.pending))
      merged[id] = { ...merged[id], ...patch };
    return merged;
  }, [data]);
  return {
    choices,
    count: Object.values(data.pending).reduce(
      (n, patch) => n + Object.keys(patch).length,
      0,
    ),
    syncing,
    failure,
    retry: () => void sync(),
    ready: offline || ready,
    choose(id: string, patch: ChartArrangementChoices) {
      const { pending, saved } = current.current;
      update({
        saved,
        pending: { ...pending, [id]: { ...pending[id], ...patch } },
      });
      void sync();
    },
  };
}
