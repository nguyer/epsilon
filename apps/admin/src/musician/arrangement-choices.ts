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

export function useArrangementChoices(userId: string, offline: boolean) {
  const key = "epsilon.charts.arrangement-choices:" + userId;
  const [data, setData] = useState(() => read(key));
  const [ready, setReady] = useState(offline);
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
    try {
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
        for (const [id, choices] of Object.entries(current.current.pending)) {
          for (const field of fields) {
            if (!mounted.current || !online.current) return;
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
              if (!(error instanceof ApiError) || error.status !== 404) return;
              accepted = false;
            }
            if (!mounted.current) return;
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
      } while (state.repeat && online.current);
    } finally {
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
    if (!offline) void sync(true);
  }, [offline, userId]);
  const choices = useMemo(() => {
    const merged = { ...data.saved };
    for (const [id, patch] of Object.entries(data.pending))
      merged[id] = { ...merged[id], ...patch };
    return merged;
  }, [data]);
  return {
    choices,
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
