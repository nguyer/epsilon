import { useArrangementChoices } from "../musician/arrangement-choices";
import { useEffect, useState } from "react";
import {
  noteActivity,
  readNoteActivity,
  restoreNotes,
  retryNotes,
} from "../musician/chart-note-store";
import { syncTranspose } from "./chart-queue";
import { queueEvents, type QueueItem } from "./sync-state";

export function useChartQueue(user: string, online: boolean, active: boolean) {
  const preferences = useArrangementChoices(user, !user || !online, active);
  const [notes, setNotes] = useState(() => readNoteActivity(user));
  const [transpose, setTranspose] = useState<QueueItem[]>([]);
  const [running, setRunning] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [transient, setTransient] = useState(false);
  const [readError, setReadError] = useState(false);
  function restore() {
    try {
      setReadError(!restoreNotes(user));
    } catch {
      setReadError(true);
    }
  }
  useEffect(() => {
    if (!user) return;
    const update = () => setNotes(readNoteActivity(user));
    noteActivity.addEventListener("change", update);
    restore();
    update();
    if (online) retryNotes(user);
    return () => noteActivity.removeEventListener("change", update);
  }, [user, online]);
  useEffect(() => {
    if (!user) return;
    const changed = (e: Event) => {
      if ((e as CustomEvent).detail === user) setAttempt((n) => n + 1);
    };
    queueEvents.addEventListener("transpose", changed);
    return () => queueEvents.removeEventListener("transpose", changed);
  }, [user]);
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    const { signal } = controller;
    setRunning(false);
    let count = 0;
    void syncTranspose(
      user,
      online,
      (items) => {
        if (signal.aborted) return;
        count = items.length;
        setTranspose(items);
        setRunning(online && count > 0);
      },
      signal,
    )
      .then(({ retry }) => {
        if (signal.aborted) return;
        setFailed(online && count > 0);
        setTransient(retry);
      })
      .catch(() => {
        if (!signal.aborted) {
          setFailed(true);
          setTransient(true);
        }
      })
      .finally(() => {
        if (!signal.aborted) setRunning(false);
      });
    return () => controller.abort();
  }, [user, online, attempt]);
  return {
    notes,
    preferences,
    transpose,
    running:
      running ||
      notes.syncing ||
      (preferences.syncing && preferences.count > 0),
    issue: readError || failed || notes.failed || !!preferences.failure,
    transient:
      transient || notes.transient || preferences.failure === "temporary",
    retry() {
      if (online) {
        if (readError) restore();
        if (preferences.count) preferences.retry();
        retryNotes(user);
        setAttempt((n) => n + 1);
      }
    },
  };
}
