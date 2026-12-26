import { t as tr } from "../i18n";
import type { ServiceDetail } from "@church/planning-model";
import type { Song, StoredChartMark } from "@church/music-model";
export type CachedPdf = ArrayBuffer | Blob;
export const cachedPdfSize = (pdf: CachedPdf | undefined) =>
  pdf instanceof ArrayBuffer ? pdf.byteLength : (pdf?.size ?? 0);

export type SavedPractice = {
  key: string;
  user: string;
  song: Song;
  pdfs: Record<string, CachedPdf>;
};
export type SavedService = {
  key: string;
  version: 1;
  user: string;
  savedAt: string;
  accessedAt?: number;
  annotations?: Record<string, StoredChartMark[]>;
  annotationsCapturedAt?: number;
  pendingPreferences?: Record<string, number>;
  service: ServiceDetail;
  songs: Record<string, Song>;
  preferences: Record<string, number>;
  pdfs: Record<string, CachedPdf>;
};
export const savedServiceKey = (user: string, service: string) =>
  `${user}:${service}`;
export function verifyService(record: SavedService) {
  if (
    record.version !== 1 ||
    record.key !== savedServiceKey(record.user, record.service.id)
  )
    throw new Error(tr("This download needs to be saved again."));
  for (const item of record.service.items) {
    if (item.kind !== "song" || !item.arrangementId) continue;
    const arrangement = record.songs[item.songId ?? ""]?.arrangements.find(
      (a) => a.id === item.arrangementId,
    );
    if (!arrangement)
      throw new Error(
        tr("A saved arrangement is missing. Download this service again."),
      );
    for (const pdf of arrangement.resources.filter((r) => r.kind === "pdf")) {
      const bytes = cachedPdfSize(record.pdfs[pdf.id]);
      if (!bytes || bytes !== pdf.bytes)
        throw new Error(
          tr("A saved PDF is incomplete. Download this service again."),
        );
    }
  }
  return record;
}
const retention = 14 * 24 * 60 * 60 * 1000;
const lastAccess = (record: SavedService) =>
  record.accessedAt ?? Date.parse(record.savedAt);
function expired(record: SavedService, now: number) {
  return !(lastAccess(record) > now - retention);
}
export class OfflineServiceStore {
  private opening: Promise<IDBDatabase> | null = null;
  constructor(
    private factory: IDBFactory | undefined = globalThis.indexedDB,
    private name = "epsilon-charts-offline-v1",
    private now = Date.now,
  ) {}
  private open() {
    if (!this.opening)
      this.opening = new Promise<IDBDatabase>((resolve, reject) => {
        if (!this.factory)
          return reject(
            new Error(tr("Offline storage is unavailable on this device.")),
          );
        const request = this.factory.open(this.name, 2);
        let expired = false;
        const timer = setTimeout(() => {
          expired = true;
          this.opening = null;
          reject(new Error(tr("Offline storage could not be opened.")));
        }, 5000);
        request.onupgradeneeded = () => {
          const db = request.result;
          for (const name of ["services", "practice"])
            if (!db.objectStoreNames.contains(name))
              db.createObjectStore(name, { keyPath: "key" }).createIndex(
                "user",
                "user",
              );
        };
        request.onerror = () => {
          clearTimeout(timer);
          this.opening = null;
          reject(request.error);
        };
        request.onsuccess = () => {
          clearTimeout(timer);
          const db = request.result;
          if (expired) {
            db.close();
            return;
          }
          db.onversionchange = () => {
            db.close();
            this.opening = null;
          };
          resolve(db);
        };
      });
    return this.opening;
  }
  // Scan snapshots one at a time so a storage overview never retains every PDF.
  async inspect(
    user: string,
    visit: (record: SavedService | SavedPractice) => void,
  ) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["services", "practice"], "readonly");
      for (const name of ["services", "practice"]) {
        const cursor = tx.objectStore(name).index("user").openCursor(user);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          visit(row.value);
          row.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }
  async listPractice(user: string): Promise<SavedPractice[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = db
        .transaction("practice")
        .objectStore("practice")
        .index("user")
        .getAll(user);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async removePractice(user: string, song: string, arrangement: string) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("practice", "readwrite");
      const table = tx.objectStore("practice");
      const request = table.get(savedServiceKey(user, song));
      request.onsuccess = () => {
        const record: SavedPractice | undefined = request.result;
        if (!record) return;
        const arrangements = record.song.arrangements.filter(
          (a) => a.id !== arrangement,
        );
        if (!arrangements.length) {
          table.delete(record.key);
          return;
        }
        const resources = new Set(
          arrangements.flatMap((a) => a.resources.map((r) => r.id)),
        );
        table.put({
          ...record,
          song: { ...record.song, arrangements },
          pdfs: Object.fromEntries(
            Object.entries(record.pdfs).filter(([id]) => resources.has(id)),
          ),
        });
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }
  async putPractice(record: SavedPractice) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("practice", "readwrite");
      const table = tx.objectStore("practice");
      const previous = table.get(record.key);
      previous.onsuccess = () => {
        const old: SavedPractice | undefined = previous.result;
        const arrangements = new Map(
          old?.song.arrangements.map((arr) => [arr.id, arr]),
        );
        for (const arr of record.song.arrangements)
          arrangements.set(arr.id, arr);
        table.put({
          ...record,
          song: { ...record.song, arrangements: [...arrangements.values()] },
          pdfs: { ...old?.pdfs, ...record.pdfs },
        });
      };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  async list(user: string): Promise<SavedService[]> {
    const db = await this.open();
    const cutoff = this.now();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("services", "readwrite");
      const records: SavedService[] = [];
      const request = tx.objectStore("services").openCursor();
      request.onsuccess = () => {
        const row = request.result;
        if (!row) return;
        const record: SavedService = row.value;
        if (expired(record, cutoff)) row.delete();
        else if (record.user === user) records.push(record);
        row.continue();
      };
      tx.oncomplete = () => resolve(records);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  async get(
    user: string,
    id: string,
    touch = true,
  ): Promise<SavedService | null> {
    let result: SavedService | null = null;
    await this.update(savedServiceKey(user, id), (record) => {
      if (record && !expired(record, this.now())) {
        result = touch ? { ...record, accessedAt: this.now() } : record;
        return touch ? result : undefined;
      }
      return record ? null : undefined;
    });
    return result && verifyService(result);
  }
  async put(record: SavedService, acknowledged: Record<string, number> = {}) {
    verifyService(record);
    await this.update(record.key, (previous) => {
      const pending = Object.fromEntries(
        Object.entries(previous?.pendingPreferences ?? {}).filter(
          ([id, value]) =>
            acknowledged[id] !== value &&
            record.service.items.some((item) => item.id === id),
        ),
      );
      return {
        ...record,
        accessedAt: Math.max(
          record.accessedAt ?? this.now(),
          previous ? lastAccess(previous) : 0,
        ),
        preferences: { ...record.preferences, ...pending },
        pendingPreferences: pending,
      };
    });
  }
  async updatePreference(
    user: string,
    service: string,
    item: string,
    value: number,
    pending: boolean,
  ) {
    await this.update(savedServiceKey(user, service), (record) => {
      if (!record || expired(record, this.now())) return undefined;
      const edits = { ...record.pendingPreferences };
      if (pending) edits[item] = value;
      else delete edits[item];
      return {
        ...record,
        accessedAt: this.now(),
        preferences: { ...record.preferences, [item]: value },
        pendingPreferences: edits,
      };
    });
  }
  private async update(
    key: string,
    change: (record?: SavedService) => SavedService | null | undefined,
  ) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("services", "readwrite");
      const store = tx.objectStore("services");
      const get = store.get(key);
      get.onsuccess = () => {
        const next = change(get.result);
        if (next === null) store.delete(key);
        else if (next) store.put(next);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(
          tx.error ?? new Error(tr("Not enough space to save this service.")),
        );
    });
  }
  async remove(user: string, id?: string, keepPending = false) {
    const db = await this.open();
    return new Promise<number>((resolve, reject) => {
      let retained = 0;
      const tx = db.transaction("services", "readwrite"),
        store = tx.objectStore("services");
      {
        const cursor = id
          ? store.openCursor(savedServiceKey(user, id))
          : store.index("user").openCursor(user);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          const record: SavedService = row.value;
          if (
            keepPending &&
            Object.keys(record.pendingPreferences ?? {}).length
          )
            retained++;
          else row.delete();
          row.continue();
        };
      }
      tx.oncomplete = () => resolve(retained);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
}
export const offlineServices = new OfflineServiceStore();
export const offlineChanges = new EventTarget();
export function onOfflineRemoval(
  callback: (row: import("./storage").StorageRow) => void,
) {
  const listener = (event: Event) => callback((event as CustomEvent).detail);
  offlineChanges.addEventListener("removed", listener);
  return () => offlineChanges.removeEventListener("removed", listener);
}
export async function clearCachedChartServices(user: string) {
  offlineChanges.dispatchEvent(new Event("clear"));
  const retained = await offlineServices.remove(user, undefined, true);
  offlineChanged();
  return retained;
}
export const offlineChanged = () =>
  offlineChanges.dispatchEvent(new Event("change"));
