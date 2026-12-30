import { sharedLeadMs } from "./presentation-clock";
import { pendingLyrics, withLocalLyrics } from "./local-lyrics";
import { pinned } from "../offline/upcoming";
import { queued } from "../offline/sync-state";
import {
  editRoom,
  type Draft,
  type Pending,
  type SlideChange,
} from "./slide-drafts";
import type { DeckItem } from "@church/slides-model";
import { collection, nativeFiles } from "../platform/files";
import { slideFont } from "./presentation-font";
import {
  blackoutOutput,
  outputForSlide,
  defaultStyle,
  mediaThumbnailUrl,
  mediaUrl,
  slideResources,
  type OutputState,
  type Room,
} from "@church/slides-model";
import type { ServicePlan } from "@church/planning-model";
import { outputThemeResources } from "./output-settings";
import { clearPresentationMedia } from "./assets";

export const emptyOutput: OutputState = {
  itemId: null,
  slideId: null,
  text: "",
  style: defaultStyle,
  blank: true,
};

export function localCue(
  room: Room,
  previous: OutputState,
  cue:
    { blank: boolean; itemId?: string } | { itemId: string; slideId: string },
  scheduledAt?: number,
  shared = false,
): OutputState | null {
  if (room.service.isTemplate) return null;
  if ("blank" in cue) {
    const video =
      shared &&
      previous.blank &&
      !cue.blank &&
      previous.media?.kind === "video";
    const result = blackoutOutput(
      room,
      previous,
      cue,
      video ? Date.now() + sharedLeadMs : undefined,
    );
    if (video && result.timing) result.timing.sharedVideo = true;
    return result;
  }
  const item = room.items.find(({ id }) => id === cue.itemId);
  const slide = item?.slides.find(({ id }) => id === cue.slideId);
  // Anchor normal timer ticks to their scheduled boundary. After a long
  // suspension start the next cue fresh rather than flashing missed slides.
  const now = Date.now();
  const at =
    scheduledAt !== undefined && scheduledAt <= now && now - scheduledAt < 1000
      ? scheduledAt
      : now;
  if (!item || !slide) return null;
  const video = shared && slide.media?.kind === "video";
  const result = outputForSlide(
    room,
    item,
    slide,
    previous,
    video ? now + sharedLeadMs : at,
  );
  if (video && result.timing) result.timing.sharedVideo = true;
  return result;
}

export type AudioCatalog = {
  songs: Record<string, import("@church/music-model").Song>;
  media: Record<string, import("@church/music-model").Resource>;
};
type SavedPresentation = {
  draft?: Draft;
  audio?: AudioCatalog;
  key: string;
  user: string;
  plan: ServicePlan;
  room: Room;
  accessed: number;
};
const retention = 14 * 24 * 60 * 60 * 1000;
const records = collection<SavedPresentation & { attachments?: never }>(
  "slides",
);

export function presentationAssets(room: Room) {
  const media = new Set<string>();
  const live = room.live.data as OutputState | null;
  const resources = [
    ...slideResources(room.items),
    ...outputThemeResources(
      room.outputs,
      room.outputThemes,
      room.items,
      live?.outputWatermarks,
    ),
  ];
  for (const item of resources) {
    for (const style of [item.style, ...(item.countdownFonts ?? [])]) {
      const url = slideFont(style);
      if (url) media.add(url);
    }
  }
  if (live?.style) {
    const url = slideFont(live.style);
    if (url) media.add(url);
  }
  for (const asset of [
    ...resources.flatMap((item) => item.media),
    live?.media,
    live?.style.backgroundMedia,
    live?.watermark?.image,
  ]) {
    if (!asset) continue;
    media.add(mediaUrl(asset));
    if (asset.kind === "video") media.add(mediaThumbnailUrl(asset));
  }
  return media;
}
export class OfflinePresentations {
  private opening?: Promise<IDBDatabase>;

  constructor(
    private factory = globalThis.indexedDB,
    private now = Date.now,
  ) {}

  private open() {
    if (!this.factory)
      return Promise.reject(new Error("IndexedDB is unavailable"));
    this.opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.factory.open("epsilon-slides-presentations", 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("presentations", {
          keyPath: "key",
        });
        store.createIndex("user", "user");
        store.createIndex("accessed", "accessed");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return this.opening;
  }

  private async run<T>(work: (store: IDBObjectStore) => () => T): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("presentations", "readwrite");
      const result = work(tx.objectStore("presentations"));
      tx.oncomplete = () => resolve(result());
      tx.onabort = () =>
        reject(tx.error ?? new Error("Storage transaction aborted"));
    });
  }

  list(user: string): Promise<ServicePlan[]> {
    const cutoff = this.now() - retention;
    if (nativeFiles)
      return records((rows) => {
        const plans: ServicePlan[] = [];
        for (const [key, entry] of rows)
          if (
            !entry.draft &&
            entry.accessed <= cutoff &&
            !pinned(entry.user, entry.plan.id)
          )
            rows.delete(key);
          else if (entry.user === user) plans.push(entry.plan);
        return plans;
      });
    return this.run((store) => {
      const stale = store
        .index("accessed")
        .openCursor(IDBKeyRange.upperBound(cutoff));
      stale.onsuccess = () => {
        if (!stale.result) return;
        if (
          !stale.result.value.draft &&
          !pinned(stale.result.value.user, stale.result.value.plan.id)
        )
          stale.result.delete();
        stale.result.continue();
      };
      const plans: ServicePlan[] = [];
      const cursor = store.index("user").openCursor(user);
      cursor.onsuccess = () => {
        if (!cursor.result) return;
        const entry: SavedPresentation = cursor.result.value;
        if (
          entry.draft ||
          entry.accessed > cutoff ||
          pinned(user, entry.plan.id)
        )
          plans.push(entry.plan);
        cursor.result.continue();
      };
      return () => plans;
    });
  }

  get(user: string, id: string, touch = true): Promise<Room | null> {
    if (nativeFiles)
      return records((rows) => {
        const key = user + ":" + id,
          entry = rows.get(key);
        if (
          !entry ||
          (!entry.draft &&
            !pinned(user, id) &&
            entry.accessed <= this.now() - retention)
        ) {
          rows.delete(key);
          return null;
        }
        if (touch) entry.accessed = this.now();
        return entry.room;
      });
    return this.run((store) => {
      const request = store.get(user + ":" + id);
      let room: Room | null = null;
      request.onsuccess = () => {
        const entry: SavedPresentation | undefined = request.result;
        if (!entry) return;
        if (
          !entry.draft &&
          !pinned(user, id) &&
          entry.accessed <= this.now() - retention
        ) {
          store.delete(entry.key);
          return;
        }
        room = entry.room;
        if (touch) store.put({ ...entry, accessed: this.now() });
      };
      return () => room;
    });
  }

  inspect(
    user: string,
    visit?: (song: import("@church/music-model").Song) => void,
    visitDeck?: (room: Room, catalog?: AudioCatalog) => void,
  ) {
    const entries: {
      plan: ServicePlan;
      bytes: number;
      urls: Set<string>;
      pending?: boolean;
    }[] = [];
    const protectedUrls = new Set<string>();
    const collect = (record: SavedPresentation) => {
      const urls = presentationAssets(record.room);
      if (record.user === user) {
        visitDeck?.(record.room, record.audio);
        for (const song of Object.values(record.audio?.songs ?? {}))
          visit?.(song);
        entries.push({
          plan: record.plan,
          pending: !!record.draft,
          bytes: new TextEncoder().encode(JSON.stringify(record)).length,
          urls,
        });
      } else for (const url of urls) protectedUrls.add(url);
    };
    if (nativeFiles)
      return records((rows) => {
        rows.forEach(collect);
        return { entries, protectedUrls };
      });
    return this.run((store) => {
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        const record: SavedPresentation = row.value;
        collect(record);
        row.continue();
      };
      return () => ({ entries, protectedUrls });
    });
  }
  async clear(user: string, id?: string) {
    let blocked = false;
    const removed = new Set<string>();
    if (nativeFiles) {
      const retained = await records((rows) => {
        const kept = new Set<string>();
        for (const [key, entry] of rows) {
          const target = entry.user === user && (!id || entry.plan.id === id);
          if (target && entry.draft) blocked = true;
          const remove = target && !entry.draft;
          if (remove) rows.delete(key);
          for (const url of presentationAssets(entry.room))
            (remove ? removed : kept).add(url);
        }
        return kept;
      });
      await clearPresentationMedia(retained, id ? removed : undefined);
      return !blocked;
    }
    const retained = await this.run((store) => {
      const retainedUrls = new Set<string>();
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) return;
        const entry: SavedPresentation = row.value;
        const target = entry.user === user && (!id || entry.plan.id === id);
        if (target && entry.draft) blocked = true;
        const remove = target && !entry.draft;
        if (remove) row.delete();
        const media = remove ? removed : retainedUrls;
        if (!remove || id) {
          for (const url of presentationAssets(entry.room)) media.add(url);
        }
        row.continue();
      };
      return () => retainedUrls;
    });
    await clearPresentationMedia(retained, id ? removed : undefined);
    return !blocked;
  }

  async pending(user: string): Promise<Pending[]> {
    const select = (entries: SavedPresentation[]) =>
      entries.flatMap(({ user: owner, room, draft }) =>
        owner === user && draft ? [{ room, draft }] : [],
      );
    if (nativeFiles) return records((rows) => select([...rows.values()]));
    return this.run((store) => {
      const all = store.index("user").getAll(user);
      return () => select(all.result);
    });
  }
  private async modify(
    user: string,
    id: string,
    update: (entry: SavedPresentation) => SavedPresentation | undefined,
  ) {
    const key = user + ":" + id;
    if (nativeFiles)
      return records((rows) => {
        const entry = rows.get(key);
        const next = entry && update(entry);
        if (next) rows.set(key, next);
        return next;
      });
    let failure: unknown;
    const result = await this.run((store) => {
      const get = store.get(key);
      let next: SavedPresentation | undefined;
      get.onsuccess = () => {
        if (get.result) {
          try {
            next = update(get.result);
            if (next) store.put(next);
          } catch (error) {
            failure = error;
          }
        }
      };
      return () => next;
    });
    if (failure) throw failure;
    return result;
  }
  async addMissing(user: string, room: Room) {
    return this.modify(user, room.service.id, (e) => {
      const missing = room.items.filter(
        (d) => !e.room.items.some((p) => p.id === d.id),
      );
      if (!missing.length) return;
      return {
        ...e,
        room: { ...e.room, items: [...e.room.items, ...missing] },
      };
    });
  }
  async edit(user: string, id: string, source: DeckItem, change: SlideChange) {
    const project = await pendingLyrics(user, [source]);
    const entry = await this.modify(user, id, (e) => ({
      ...e,
      ...editRoom(project(e.room), e.draft, source, change),
      accessed: this.now(),
    }));
    if (!entry?.draft) throw new Error("Presentation unavailable");
    queued(user, "slides", {
      ...entry.room.service,
      count: entry.draft.changes.length,
    });
    return {
      draft: entry.draft,
      room: await withLocalLyrics(user, entry.room),
    };
  }
  async stageResolution(user: string, version: string, next: Pending) {
    const updated = await this.modify(user, next.room.service.id, (e) =>
      e.draft?.version === version
        ? {
            ...e,
            ...next,
            room: { ...next.room, peers: [] },
            accessed: this.now(),
          }
        : undefined,
    );
    if (!updated) throw new Error("Stale draft");
  }
  async forgetMissing(user: string, id: string, version: string) {
    const key = user + ":" + id;
    if (nativeFiles)
      return records((rows) => {
        if (rows.get(key)?.draft?.version === version) rows.delete(key);
      });
    return this.run((store) => {
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result?.draft?.version === version) store.delete(key);
      };
      return () => {};
    });
  }
  async resolve(user: string, version: string, room: Room) {
    return !!(await this.modify(user, room.service.id, (e) =>
      e.draft?.version === version
        ? {
            ...e,
            draft: undefined,
            room: { ...room, peers: [] },
            accessed: this.now(),
          }
        : undefined,
    ));
  }
  audio(user: string, id: string) {
    if (nativeFiles) return records((rows) => rows.get(user + ":" + id)?.audio);
    return this.run((store) => {
      const record = store.get(user + ":" + id);
      return () => (record.result as SavedPresentation | undefined)?.audio;
    });
  }
  saveAudio(user: string, id: string, audio: AudioCatalog) {
    if (nativeFiles)
      return records((rows) => {
        const entry = rows.get(user + ":" + id);
        if (entry) entry.audio = audio;
      });
    return this.run((store) => {
      const request = store.get(user + ":" + id);
      request.onsuccess = () => {
        if (request.result) store.put({ ...request.result, audio });
      };
      return () => {};
    });
  }
  put(user: string, plan: ServicePlan, room: Room) {
    if (plan.id !== room.service.id || room.service.isTemplate)
      return Promise.resolve();
    const key = user + ":" + plan.id;
    if (nativeFiles)
      return records((rows) => {
        const old = rows.get(key);
        if (old?.draft || (old && old.plan.revision > plan.revision)) return;
        rows.set(key, {
          key,
          user,
          plan,
          room: { ...room, peers: [] },
          audio: rows.get(key)?.audio,
          accessed: this.now(),
        });
      });
    return this.run((store) => {
      const existing = store.get(key);
      existing.onsuccess = () =>
        existing.result?.draft || existing.result?.plan.revision > plan.revision
          ? undefined
          : store.put({
              audio: existing.result?.audio,
              key,
              user,
              plan,
              room: { ...room, peers: [] },
              accessed: this.now(),
            });
      return () => {};
    });
  }
}
export const offlinePresentations = new OfflinePresentations();
