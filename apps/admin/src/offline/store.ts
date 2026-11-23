import { t as tr } from "../i18n";
import type { ServiceDetail, ServiceType } from "@church/planning-model";
import type { Song } from "@church/music-model";
export type SavedService = {
  key: string;
  version: 1;
  user: string;
  savedAt: string;
  service: ServiceDetail;
  songs: Record<string, Song>;
  preferences: Record<string, number>;
  types: ServiceType[];
  pdfs: Record<string, Blob>;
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
      const blob = record.pdfs[pdf.id];
      if (!blob || !blob.size || blob.size !== pdf.bytes)
        throw new Error(
          tr("A saved PDF is incomplete. Download this service again."),
        );
    }
  }
  return record;
}
export class OfflineServiceStore {
  private opening: Promise<IDBDatabase> | null = null;
  constructor(
    private factory: IDBFactory | undefined = globalThis.indexedDB,
    private name = "epsilon-charts-offline-v1",
  ) {}
  private open() {
    if (!this.opening)
      this.opening = new Promise<IDBDatabase>((resolve, reject) => {
        if (!this.factory)
          return reject(
            new Error(tr("Offline storage is unavailable on this device.")),
          );
        const request = this.factory.open(this.name, 1);
        let expired = false;
        const timer = setTimeout(() => {
          expired = true;
          this.opening = null;
          reject(new Error(tr("Offline storage could not be opened.")));
        }, 5000);
        request.onupgradeneeded = () =>
          request.result
            .createObjectStore("services", { keyPath: "key" })
            .createIndex("user", "user");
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
  async list(user: string): Promise<SavedService[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("services", "readonly");
      const request = tx.objectStore("services").index("user").getAll(user);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  async get(user: string, id: string): Promise<SavedService | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("services", "readonly");
      const request = tx.objectStore("services").get(savedServiceKey(user, id));
      tx.oncomplete = () => {
        try {
          resolve(request.result ? verifyService(request.result) : null);
        } catch (error) {
          reject(error);
        }
      };
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
  async put(record: SavedService) {
    verifyService(record);
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("services", "readwrite");
      tx.objectStore("services").put(record);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(
          tx.error ?? new Error(tr("Not enough space to save this service.")),
        );
    });
  }
  async remove(user: string, id?: string) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("services", "readwrite"),
        store = tx.objectStore("services");
      if (id) store.delete(savedServiceKey(user, id));
      else {
        const cursor = store.index("user").openCursor(user);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (row) {
            row.delete();
            row.continue();
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
}
export const offlineServices = new OfflineServiceStore();
export const offlineChanges = new EventTarget();
export const offlineChanged = () =>
  offlineChanges.dispatchEvent(new Event("change"));
