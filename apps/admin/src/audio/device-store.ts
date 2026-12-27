import { checksum } from "../offline/integrity";
import { t as tr } from "../i18n";
import type { AudioGroup } from "./groups";
export type SavedAudio = {
  group?: AudioGroup;
  key: string;
  user: string;
  id: string;
  name: string;
  bytes: number;
  blocks: number;
  savedBlocks: number;
  savedBytes: number;
  downloaded?: boolean;
  automaticAt?: number;
};
type Block = { key: string; file: string; data: ArrayBuffer };
export interface AudioStore {
  get(key: string): Promise<ArrayBuffer | null>;
  put(block: Block, file: SavedAudio): Promise<boolean>;
  blockKeys(file: string): Promise<Set<string>>;
  putBatch(batch: Block[], file: SavedAudio): Promise<boolean>;
  markDownloaded(key: string, automatic?: boolean): Promise<boolean>;
  rememberGroups?(user: string, groups: Map<string, AudioGroup>): Promise<void>;
  files(user: string): Promise<SavedAudio[]>;
  clear(
    user: string,
    resourceIds?: readonly string[],
    olderThan?: number,
  ): Promise<void>;
}
export class DeviceAudioStore implements AudioStore {
  private opening: Promise<IDBDatabase> | null = null;
  constructor(
    private factory: IDBFactory | undefined = globalThis.indexedDB,
    private name = "epsilon-audio-v1",
  ) {}
  private open() {
    if (!this.opening)
      this.opening = new Promise<IDBDatabase>((resolve, reject) => {
        if (!this.factory) {
          reject(new Error(tr("Device audio storage is unavailable.")));
          return;
        }
        let expired = false;
        const timer = setTimeout(() => {
          expired = true;
          reject(new Error(tr("Device audio storage is unavailable.")));
        }, 2000);
        const request = this.factory.open(this.name, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          db.createObjectStore("blocks", { keyPath: "key" }).createIndex(
            "file",
            "file",
          );
          db.createObjectStore("files", { keyPath: "key" }).createIndex(
            "user",
            "user",
          );
        };
        request.onsuccess = () => {
          clearTimeout(timer);
          if (expired) {
            request.result.close();
            return;
          }
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            this.opening = null;
          };
          resolve(db);
        };
        request.onerror = () => {
          clearTimeout(timer);
          reject(request.error);
        };
      });
    return this.opening;
  }
  async get(key: string) {
    try {
      const db = await this.open();
      return await new Promise<ArrayBuffer | null>((resolve, reject) => {
        const tx = db.transaction("blocks", "readonly"),
          request = tx.objectStore("blocks").get(key);
        let result: ArrayBuffer | null = null;
        request.onsuccess = () => {
          const data = request.result?.data;
          if (
            data instanceof ArrayBuffer &&
            (request.result.checksum === undefined ||
              request.result.checksum === checksum(data))
          )
            result = data;
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } catch {
      return null;
    }
  }
  async blockKeys(file: string) {
    const db = await this.open();
    return await new Promise<Set<string>>((resolve, reject) => {
      const tx = db.transaction("blocks", "readonly");
      const request = tx.objectStore("blocks").index("file").getAllKeys(file);
      request.onsuccess = () => resolve(new Set(request.result.map(String)));
      request.onerror = () => reject(request.error);
    });
  }
  put(block: Block, file: SavedAudio) {
    return this.writeBlocks([block], file, true);
  }
  putBatch(batch: Block[], file: SavedAudio) {
    return this.writeBlocks(batch, file, false);
  }
  private async writeBlocks(
    batch: Block[],
    file: SavedAudio,
    replace: boolean,
  ) {
    try {
      const db = await this.open();
      return await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction(["blocks", "files"], "readwrite");
        const blocks = tx.objectStore("blocks");
        const files = tx.objectStore("files");
        const meta = files.get(file.key);
        meta.onsuccess = () => {
          const previous = meta.result as SavedAudio | undefined;
          let savedBlocks = previous?.savedBlocks ?? 0;
          let savedBytes = previous?.savedBytes ?? 0;
          let remaining = batch.length;
          for (const block of batch) {
            const verified = { ...block, checksum: checksum(block.data) };
            const old = blocks.getKey(block.key);
            old.onsuccess = () => {
              if (old.result === undefined) {
                savedBlocks++;
                savedBytes += block.data.byteLength;
                blocks.put(verified);
              } else if (replace) {
                blocks.put(verified);
              }
              if (--remaining === 0)
                files.put({
                  ...file,
                  automaticAt: previous?.automaticAt,
                  group: file.group ?? previous?.group,
                  downloaded: previous ? previous.downloaded : false,
                  savedBlocks: Math.min(file.blocks, savedBlocks),
                  savedBytes: Math.min(file.bytes, savedBytes),
                });
            };
          }
        };
        tx.oncomplete = () => resolve(true);
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } catch {
      return false;
    }
  }
  async markDownloaded(key: string, automatic = false) {
    try {
      const db = await this.open();
      return await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction("files", "readwrite");
        const files = tx.objectStore("files");
        const request = files.get(key);
        let complete = false;
        request.onsuccess = () => {
          const file = request.result as SavedAudio | undefined;
          if (
            !file ||
            file.savedBlocks !== file.blocks ||
            file.savedBytes !== file.bytes
          )
            return;
          complete = true;
          if (
            !automatic ||
            file.downloaded === false ||
            file.automaticAt !== undefined
          )
            files.put({
              ...file,
              downloaded: true,
              automaticAt: automatic ? Date.now() : undefined,
            });
        };
        tx.oncomplete = () => resolve(complete);
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } catch {
      return false;
    }
  }
  async rememberGroups(user: string, groups: Map<string, AudioGroup>) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      const request = tx.objectStore("files").index("user").openCursor(user);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const file: SavedAudio = cursor.value;
        const group = groups.get(file.id);
        if (group && JSON.stringify(group) !== JSON.stringify(file.group))
          cursor.update({ ...file, group });
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }
  async files(user: string) {
    try {
      const db = await this.open();
      return await new Promise<SavedAudio[]>((resolve, reject) => {
        const tx = db.transaction("files", "readonly"),
          request = tx.objectStore("files").index("user").getAll(user);
        let result: SavedAudio[] = [];
        request.onsuccess = () => {
          result = request.result;
        };
        tx.oncomplete = () => resolve(result);
        tx.onabort = tx.onerror = () => reject(tx.error);
      });
    } catch {
      return [];
    }
  }
  async clear(
    user: string,
    resourceIds?: readonly string[],
    olderThan?: number,
  ) {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["blocks", "files"], "readwrite"),
        files = tx.objectStore("files"),
        blocks = tx.objectStore("blocks"),
        cursor = files.index("user").openCursor(user);
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        if (
          (olderThan !== undefined &&
            ((row.value as SavedAudio).automaticAt ?? Infinity) >= olderThan) ||
          (resourceIds && !resourceIds.includes((row.value as SavedAudio).id))
        ) {
          row.continue();
          return;
        }
        const chunks = blocks.index("file").openCursor(row.primaryKey);
        chunks.onsuccess = () => {
          const chunk = chunks.result;
          if (chunk) {
            chunk.delete();
            chunk.continue();
          }
        };
        row.delete();
        row.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }
}
