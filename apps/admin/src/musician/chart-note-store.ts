import { storedChartMark, type StoredChartMark } from "@church/music-model";
import { api } from "../api";
import { t as tr } from "../i18n";

type Pending = [string, StoredChartMark | null];
type Notes = { records: StoredChartMark[]; error: string };
type Cache = {
  records: StoredChartMark[];
  pending: Pending[];
  migrated: string[];
  syncedAt?: number;
};

export class ChartNoteDocument {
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
    userId: string,
    arrangementId: string,
    document: string,
    offline?: { records: StoredChartMark[]; savedAt: number },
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
      const cached = localStorage.getItem(this.cacheKey);
      if (cached) {
        const value = JSON.parse(cached) as Cache;
        this.notes.records = storedChartMark.array().parse(value.records);
        this.pending = new Map(value.pending);
        this.migrated = new Set(value.migrated);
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
      localStorage.setItem(
        this.cacheKey,
        JSON.stringify({
          records: this.notes.records,
          pending: [...this.pending],
          migrated: [...this.migrated],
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
    if (!navigator.onLine) return;
    if (this.syncing) {
      this.syncAgain = true;
      return;
    }
    this.syncing = true;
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
        const server = await api<StoredChartMark[]>(
          this.path,
          "GET",
          undefined,
          AbortSignal.timeout(10000),
        );
        this.syncedAt = Date.now();
        this.update(this.mergePending(server), "");
        this.persist();
      } while (this.syncAgain);
    } catch {
      if (this.pending.size)
        this.update(
          this.notes.records,
          tr(
            "Annotations are saved on this device and will sync when Charts reconnects.",
          ),
        );
    } finally {
      this.syncing = false;
    }
  };
}

export function chartNoteId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
