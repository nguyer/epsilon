import { pinned } from "./upcoming";
import { hasPendingNotes } from "../musician/chart-note-store";
import { queueEvents } from "./sync-state";
import {
  nativeFiles,
  collection,
  readAttachment,
  type Attachment,
} from "../platform/files";
import { t as tr } from "../i18n";
import type { ServiceDetail } from "@church/planning-model";
import type { Song, StoredChartMark } from "@church/music-model";
export type CachedPdf = ArrayBuffer | Blob;
export const cachedPdfSize = (
  pdf: ArrayBuffer | Pick<Blob, "size"> | undefined,
) => (pdf instanceof ArrayBuffer ? pdf.byteLength : (pdf?.size ?? 0));

export type SavedPractice = {
  key: string;
  user: string;
  song: Song;
  pdfs: Record<string, CachedPdf>;
};
export type SavedService = {
  pdfChecksums?: Record<string, number>;
  key: string;
  version: 1;
  user: string;
  savedAt: string;
  accessedAt?: number;
  annotations?: Record<string, StoredChartMark[]>;
  annotationsCapturedAt?: number;
  preferencesUpdatedAt?: number;
  pendingPreferences?: Record<string, number>;
  service: ServiceDetail;
  songs: Record<string, Song>;
  preferences: Record<string, number>;
  pdfs: Record<string, CachedPdf>;
};
export const savedServiceKey = (user: string, service: string) =>
  `${user}:${service}`;
export type ChartSummary<T extends SavedService | SavedPractice> = Omit<
  T,
  "pdfs"
> & { pdfs: Record<string, ArrayBuffer | Pick<Blob, "size">> };
export function verifyService<T extends ChartSummary<SavedService>>(record: T) {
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
          tr("The PDF {v0} is incomplete or invalid.", { v0: pdf.name }),
        );
    }
  }
  return record;
}
const retention = 14 * 24 * 60 * 60 * 1000;
const lastAccess = (record: SavedService) =>
  record.accessedAt ?? Date.parse(record.savedAt);
export function chartPending(record: ChartSummary<SavedService>) {
  return (
    Object.keys(record.pendingPreferences ?? {}).length > 0 ||
    record.service.items?.some(
      (i) => !!i.arrangementId && hasPendingNotes(record.user, i.arrangementId),
    )
  );
}
function expired(record: SavedService, now: number) {
  return (
    !(lastAccess(record) > now - retention) &&
    !chartPending(record) &&
    !pinned(record.user, record.service.id)
  );
}
type NativeChart<T> = { record: T; attachments: Record<string, Attachment> };
const services = collection<NativeChart<SavedService>>("services");
const practice = collection<NativeChart<SavedPractice>>("practice");
async function hydrate<T extends SavedService | SavedPractice>({
  record,
  attachments,
}: NativeChart<T>): Promise<T> {
  const pdfs: Record<string, CachedPdf> = {};
  for (const [id, ref] of Object.entries(attachments))
    pdfs[id] = await readAttachment(
      "service" in record ? "services" : "practice",
      ref,
    );
  return { ...record, pdfs };
}
async function attachPdfs(
  pdfs: Record<string, CachedPdf>,
  attach: (blob: Blob) => Promise<Attachment>,
) {
  const result: Record<string, Attachment> = {};
  for (const [id, pdf] of Object.entries(pdfs))
    result[id] = await attach(
      pdf instanceof Blob ? pdf : new Blob([pdf], { type: "application/pdf" }),
    );
  return result;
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
    visit: (
      record: ChartSummary<SavedService> | ChartSummary<SavedPractice>,
    ) => void,
    servicesOnly = false,
  ) {
    if (nativeFiles) {
      const collect = ({
        record,
        attachments,
      }: NativeChart<SavedPractice | SavedService>) => {
        if (record.user !== user) return;
        visit({ ...record, pdfs: attachments });
      };
      await services((rows) => rows.forEach(collect));
      if (!servicesOnly) await practice((rows) => rows.forEach(collect));
      return;
    }
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const names = servicesOnly ? ["services"] : ["services", "practice"];
      const tx = db.transaction(names, "readonly");
      for (const name of names) {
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
  async practiceSummaries(
    user: string,
  ): Promise<Pick<SavedPractice, "song">[]> {
    if (!nativeFiles) return this.listPractice(user);
    return practice((rows) =>
      [...rows.values()]
        .filter((entry) => entry.record.user === user)
        .map(({ record }) => ({ song: record.song })),
    );
  }
  async getPractice(user: string, song: string) {
    if (!nativeFiles)
      return (await this.listPractice(user)).find((r) => r.song.id === song);
    return practice((rows) => {
      const entry = rows.get(savedServiceKey(user, song));
      return entry ? hydrate(entry) : undefined;
    });
  }
  async listPractice(user: string): Promise<SavedPractice[]> {
    if (nativeFiles)
      return practice(async (rows) => {
        const result: SavedPractice[] = [];
        for (const entry of rows.values())
          if (entry.record.user === user) result.push(await hydrate(entry));
        return result;
      });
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
    if (hasPendingNotes(user, arrangement))
      throw new Error(
        tr("Reconnect to sync pending changes before clearing this service."),
      );
    if (nativeFiles)
      return practice((rows) => {
        const key = savedServiceKey(user, song),
          entry = rows.get(key);
        if (!entry) return;
        const value = entry.record.song;
        value.arrangements = value.arrangements.filter(
          (a) => a.id !== arrangement,
        );
        if (!value.arrangements.length) rows.delete(key);
        const keep = new Set(
          value.arrangements.flatMap((a) => a.resources.map((r) => r.id)),
        );
        for (const id of Object.keys(entry.attachments))
          if (!keep.has(id)) delete entry.attachments[id];
      });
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
    if (nativeFiles)
      return practice(async (rows, attach) => {
        const old = rows.get(record.key);
        const arrangements = new Map(
          old?.record.song.arrangements.map((a) => [a.id, a]),
        );
        for (const a of record.song.arrangements) arrangements.set(a.id, a);
        rows.set(record.key, {
          record: {
            ...record,
            pdfs: {},
            song: { ...record.song, arrangements: [...arrangements.values()] },
          },
          attachments: {
            ...old?.attachments,
            ...(await attachPdfs(record.pdfs, attach)),
          },
        });
      });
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
  async list(user: string): Promise<ChartSummary<SavedService>[]> {
    if (nativeFiles)
      return services((rows) => {
        const result: ChartSummary<SavedService>[] = [];
        for (const [key, entry] of rows) {
          if (entry.record.user === user && expired(entry.record, this.now()))
            rows.delete(key);
          else if (entry.record.user === user)
            result.push({ ...entry.record, pdfs: entry.attachments });
        }
        return result;
      });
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
        if (record.user === user && expired(record, cutoff)) row.delete();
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
    if (nativeFiles)
      return services(async (rows) => {
        const key = savedServiceKey(user, id),
          entry = rows.get(key);
        if (!entry) return null;
        if (touch && expired(entry.record, this.now())) {
          rows.delete(key);
          return null;
        }
        if (touch) entry.record.accessedAt = this.now();
        return verifyService(await hydrate(entry));
      });
    let result: SavedService | null = null;
    await this.update(savedServiceKey(user, id), (record) => {
      if (record && (!touch || !expired(record, this.now()))) {
        result = touch ? { ...record, accessedAt: this.now() } : record;
        return touch ? result : undefined;
      }
      return record ? null : undefined;
    });
    return result && verifyService(result);
  }
  async put(record: SavedService, startedAt = Infinity) {
    verifyService(record);
    await this.update(record.key, (previous) => {
      if (previous && previous.service.revision > record.service.revision)
        return undefined;
      const pending = previous?.pendingPreferences ?? {};
      // An older in-flight download must not roll back a concurrent save.
      const recent =
        previous && (previous.preferencesUpdatedAt ?? 0) >= startedAt
          ? previous.preferences
          : {};
      return {
        ...record,
        accessedAt: Math.max(
          record.accessedAt ?? this.now(),
          previous ? lastAccess(previous) : 0,
        ),
        preferences: { ...record.preferences, ...recent, ...pending },
        preferencesUpdatedAt: previous?.preferencesUpdatedAt,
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
    let stored = false;
    await this.update(savedServiceKey(user, service), (record) => {
      if (!record || expired(record, this.now())) return undefined;
      stored = true;
      const edits = { ...record.pendingPreferences };
      if (pending) edits[item] = value;
      else delete edits[item];
      return {
        ...record,
        accessedAt: this.now(),
        preferences: { ...record.preferences, [item]: value },
        pendingPreferences: edits,
        preferencesUpdatedAt: this.now(),
      };
    });
    if (stored && pending)
      queueEvents.dispatchEvent(new CustomEvent("transpose", { detail: user }));
    return stored;
  }
  async acknowledge(
    user: string,
    service: string,
    values: Record<string, number>,
  ) {
    await this.update(savedServiceKey(user, service), (record) => {
      if (!record) return;
      const pending = { ...record.pendingPreferences };
      for (const [item, value] of Object.entries(values))
        if (pending[item] === value) delete pending[item];
      return {
        ...record,
        pendingPreferences: pending,
        preferencesUpdatedAt: this.now(),
        accessedAt: this.now(),
      };
    });
  }
  private async update(
    key: string,
    change: (record?: SavedService) => SavedService | null | undefined,
  ) {
    if (nativeFiles)
      return services(async (rows, attach) => {
        const old = rows.get(key);
        const next = change(old?.record);
        if (next === null) rows.delete(key);
        else if (next)
          rows.set(key, {
            record: { ...next, pdfs: {} },
            attachments:
              next.pdfs === old?.record.pdfs
                ? old.attachments
                : await attachPdfs(next.pdfs, attach),
          });
      });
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
  async remove(user: string, id?: string, keepPending = true) {
    if (nativeFiles)
      return services((rows) => {
        let retained = 0;
        for (const [key, { record }] of rows) {
          if (record.user !== user || (id && record.service.id !== id))
            continue;
          if (keepPending && chartPending(record)) retained++;
          else rows.delete(key);
        }
        return retained;
      });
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
          if (keepPending && chartPending(record)) retained++;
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
