import { retryable } from "../offline/sync-state";
import { appStorage, preferenceKeys } from "../platform/preferences";
import { storedChartMark, type StoredChartMark } from "@church/music-model";
import { api } from "../api";
import { t as tr } from "../i18n";

type Pending = [string, StoredChartMark | null];
type Notes = { records: StoredChartMark[]; error: string };
type Cache = {
  records: StoredChartMark[];
  pending: Pending[];
  migrated: string[];
  title?: string;
  syncedAt?: number;
};

export const noteActivity = new EventTarget();
const jobs = new Map<
  string,
  {
    user: string;
    count: number;
    syncing: boolean;
    failed: boolean;
    transient: boolean;
    title: string;
    arrangement: string;
    document: ChartNoteDocument;
    retry: () => Promise<void>;
  }
>();
export function readNoteActivity(user: string) {
  const active = [...jobs.values()].filter((job) => job.user === user);
  return {
    items: active.map((j) => ({
      id: j.arrangement,
      title: j.title,
      count: j.count,
    })),
    pending: active.reduce((total, j) => total + j.count, 0),
    syncing: active.some((j) => j.syncing),
    transient: active.some((j) => j.transient),
    failed: active.some((j) => j.failed),
  };
}
export async function retryNotes(user: string) {
  await Promise.all(
    [...jobs.values()]
      .filter((job) => job.user === user)
      .map((job) => job.retry()),
  );
}
const notePrefix = (user: string) => "epsilon.chart-notes.v2:" + user + ":";
// The stored document already includes its unacknowledged puts and erases.
// Rebuild the work list from those records rather than duplicating pen data.
export function restoreNotes(user: string) {
  let unreadable = false;
  for (const key of preferenceKeys(notePrefix(user))) {
    try {
      if (jobs.has(key)) continue;
      const suffix = key.slice(notePrefix(user).length);
      const split = suffix.indexOf(":");
      if (split <= 0) continue;
      const arrangement = suffix.slice(0, split),
        doc = suffix.slice(split + 1);
      if (!/^[a-zA-Z0-9_-]+$/.test(arrangement) || !/^(pdf|chart):.+/.test(doc))
        continue;
      const value = JSON.parse(
        appStorage().getItem(key) ?? "null",
      ) as Cache | null;
      if (value?.pending?.length)
        ChartNoteDocument.open(
          user,
          arrangement,
          doc,
          undefined,
          value.title,
        ).register();
    } catch {
      unreadable = true;
    }
  }
  return !unreadable;
}
export function hasPendingNotes(user: string, arrangement: string) {
  return [...jobs.values()].some(
    (j) => j.user === user && j.arrangement === arrangement,
  );
}
export class ChartNoteDocument {
  static open(...args: ConstructorParameters<typeof ChartNoteDocument>) {
    const key = notePrefix(args[0]) + args[1] + ":" + args[2];
    return jobs.get(key)?.document ?? new ChartNoteDocument(...args);
  }
  register() {
    this.report();
  }
  private transient = false;
  private report() {
    const previous = jobs.get(this.cacheKey);
    if (!this.pending.size) {
      if (!previous || previous.document !== this) return;
      jobs.delete(this.cacheKey);
    } else {
      const failed = !!this.notes.error && !this.syncing;
      if (
        previous?.count === this.pending.size &&
        previous.syncing === this.syncing &&
        previous.failed === failed &&
        previous.retry === this.sync
      )
        return;
      jobs.set(this.cacheKey, {
        user: this.userId,
        count: this.pending.size,
        syncing: this.syncing,
        failed,
        transient: this.transient,
        arrangement: this.arrangementId,
        title: this.title || tr("Annotations"),
        document: this,
        retry: this.sync,
      });
    }
    noteActivity.dispatchEvent(new Event("change"));
  }
  private notes: Notes = { records: [], error: "" };
  private pending = new Map<string, StoredChartMark | null>();
  private migrated = new Set<string>();
  private listeners = new Set<() => void>();
  private syncing = false;
  private syncAgain = false;
  private syncedAt = 0;
  private cacheKey: string;
  private path: string;

  constructor(
    private userId: string,
    private arrangementId: string,
    document: string,
    offline?: { records: StoredChartMark[]; savedAt: number },
    private title?: string,
  ) {
    this.cacheKey = [
      "epsilon.chart-notes.v2",
      userId,
      arrangementId,
      document,
    ].join(":");
    this.path =
      "/chart-preferences/annotations/" +
      arrangementId +
      "/" +
      encodeURIComponent(document);
    try {
      const cached = appStorage().getItem(this.cacheKey);
      if (cached) {
        const value = JSON.parse(cached) as Cache;
        this.notes.records = storedChartMark.array().parse(value.records);
        this.pending = new Map(value.pending);
        this.migrated = new Set(value.migrated);
        this.title ??= value.title;
        this.syncedAt = value.syncedAt ?? 0;
      }
    } catch {
      this.notes.error = tr("Saved annotations could not be read.");
    }
    if (offline && offline.savedAt >= this.syncedAt) {
      this.notes.records = this.mergePending(offline.records);
      this.syncedAt = offline.savedAt;
    }
  }

  snapshot = () => this.notes;
  subscribe = (listener: () => void) => {
    if (!this.listeners.size) {
      window.addEventListener("online", this.sync);
      window.addEventListener("focus", this.sync);
      document.addEventListener("visibilitychange", this.syncWhenVisible);
      this.report();
      void this.sync();
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        window.removeEventListener("online", this.sync);
        window.removeEventListener("focus", this.sync);
        document.removeEventListener("visibilitychange", this.syncWhenVisible);
      }
    };
  };

  private update(records: StoredChartMark[], error = this.notes.error) {
    this.notes = { records, error };
    for (const listener of this.listeners) listener();
  }

  edit(put: StoredChartMark[], remove: string[]) {
    const records = new Map(
      this.notes.records.map((entry) => [entry.id, entry]),
    );
    for (const id of remove) {
      records.delete(id);
      this.pending.set(id, null);
    }
    for (const entry of put) {
      records.set(entry.id, entry);
      this.pending.set(entry.id, entry);
    }
    this.update([...records.values()]);
  }

  importedLegacy(key: string) {
    return this.migrated.has(key);
  }

  importLegacy(key: string, records: StoredChartMark[]) {
    if (this.migrated.has(key) || !records.length) return;
    this.migrated.add(key);
    this.edit(records, []);
    this.flush();
  }

  private persist() {
    try {
      appStorage().setItem(
        this.cacheKey,
        JSON.stringify({
          records: this.notes.records,
          pending: [...this.pending],
          migrated: [...this.migrated],
          title: this.title,
          syncedAt: this.syncedAt,
        }),
      );
    } catch {
      this.update(
        this.notes.records,
        tr("Annotations could not be saved on this device."),
      );
    }
  }

  flush = () => {
    if (!this.pending.size) return;
    this.persist();
    this.report();
    void this.sync();
  };

  private mergePending(server: StoredChartMark[]) {
    const records = new Map(server.map((entry) => [entry.id, entry]));
    for (const [id, entry] of this.pending) {
      if (entry) records.set(id, entry);
      else records.delete(id);
    }
    return [...records.values()];
  }

  private syncWhenVisible = () => {
    if (document.visibilityState === "visible") this.refresh();
  };

  refresh() {
    if (this.listeners.size) void this.sync();
  }

  private sync = async () => {
    if (navigator.onLine === false) return;
    if (this.syncing) {
      this.syncAgain = true;
      return;
    }
    this.syncing = true;
    this.report();
    try {
      do {
        this.syncAgain = false;
        const changes = [...this.pending];
        while (changes.length) {
          const part = changes.splice(0, 3);
          await api(
            this.path,
            "PATCH",
            {
              put: part.flatMap(([, entry]) => (entry ? [entry] : [])),
              remove: part.flatMap(([id, entry]) => (entry ? [] : [id])),
            },
            AbortSignal.timeout(10000),
          );
          for (const [id, entry] of part)
            if (this.pending.get(id) === entry) this.pending.delete(id);
        }
        // A successful PATCH is durable even if refreshing the document fails.
        if (this.syncAgain || jobs.has(this.cacheKey)) this.persist();
        const server = await api<StoredChartMark[]>(
          this.path,
          "GET",
          undefined,
          AbortSignal.timeout(10000),
        );
        this.transient = false;
        this.syncedAt = Date.now();
        this.update(this.mergePending(server), "");
        this.persist();
      } while (this.syncAgain);
    } catch (error) {
      this.transient = retryable(error);
      if (this.pending.size) {
        this.persist();
        this.update(
          this.notes.records,
          tr(
            "Annotations are saved on this device and will sync when Charts reconnects.",
          ),
        );
      }
    } finally {
      this.syncing = false;
      this.report();
    }
  };
}

export { createBrowserId as chartNoteId } from "../browser-id";
