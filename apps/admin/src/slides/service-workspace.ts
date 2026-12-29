import { useSyncExternalStore } from "react";
import type { ServiceDetail, StaffingDetail } from "@church/planning-model";
import type { Song } from "@church/music-model";
import { changeKey, type Change } from "./service-channel";

// Session projections are never written to someone else's offline queue.
const events = new EventTarget();
type Entry = { service: string; changes: Map<string, Change> };
let view: Entry | undefined;
export function publish(service: string, change: Change) {
  const changes = new Map(view?.service === service ? view.changes : undefined);
  changes.set(changeKey(change), change);
  view = { service, changes };
  events.dispatchEvent(new Event("view"));
}
export function clearSession() {
  view = undefined;
  events.dispatchEvent(new Event("view"));
}
function subscribe(fn: () => void) {
  events.addEventListener("view", fn);
  return () => events.removeEventListener("view", fn);
}
export function useChanges() {
  return useSyncExternalStore(subscribe, () => view);
}
export function savedChange(
  user: string,
  service: string | undefined,
  change: Change,
  base?: Change,
) {
  events.dispatchEvent(
    new CustomEvent("save", { detail: { user, service, change, base } }),
  );
}
export function listen(
  fn: (
    user: string,
    service: string | undefined,
    change: Change,
    base?: Change,
  ) => void,
) {
  const receive = (e: Event) => {
    const { user, service, change, base } = (e as CustomEvent).detail;
    fn(user, service, change, base);
  };
  events.addEventListener("save", receive);
  return () => events.removeEventListener("save", receive);
}
export function ordered<T extends { id: string }>(items: T[], ids: string[]) {
  const byId = new Map(items.map((i) => [i.id, i]));
  if (
    new Set(ids).size !== ids.length ||
    ids.length !== items.length ||
    ids.some((id) => !byId.has(id))
  )
    return items;
  return ids.map((id) => byId.get(id)!);
}
export function projectedPlan(
  plan: ServiceDetail | null,
  v: Entry | undefined,
  songs: Song[],
) {
  if (!plan || v?.service !== plan.id) return plan;
  const order = v.changes.get("order:");
  const items = (
    order?.kind === "order" ? ordered(plan.items, order.ids) : plan.items
  ).map((i, position) => {
    const c = v.changes.get("song:" + i.id);
    const part =
      c?.kind === "song" && c.song === i.songId
        ? songs
            .find((s) => s.id === c.song)
            ?.arrangements.find((a) => a.id === c.arrangement)
        : undefined;
    return part && c?.kind === "song"
      ? {
          ...i,
          position,
          arrangementId: part.id,
          arrangementName: part.name,
          scheduledKey: c.key,
          musicalKey: c.key ?? part.musicalKey,
          albumArtVersion: part.albumArtVersion,
        }
      : { ...i, position };
  });
  return { ...plan, items };
}
export function projectedStaff(
  staff: StaffingDetail | null,
  service: string,
  v: Entry | undefined,
): StaffingDetail | null {
  if (!staff || v?.service !== service) return staff;
  return {
    ...staff,
    slots: staff.slots.map((s) => {
      const c = v.changes.get("assignment:" + s.id);
      return c?.kind === "assignment" && s.userId !== c.user
        ? { ...s, userId: c.user, status: "Unconfirmed" }
        : s;
    }),
  };
}
export function projectedSong(song: Song | null, v: Entry | undefined) {
  if (!song || !v) return song;
  return {
    ...song,
    arrangements: song.arrangements.map((a) => {
      const c = v.changes.get("lyrics:" + a.id);
      return c?.kind === "lyrics"
        ? { ...a, chart: c.chart, musicalKey: c.key }
        : a;
    }),
  };
}
