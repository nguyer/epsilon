import { appStorage } from "../platform/preferences";
import { checksum } from "./integrity";
import type { Ready } from "./prepare";

export const day = 86400000;
export function fingerprint(parts: unknown) {
  return checksum(new TextEncoder().encode(JSON.stringify(parts)).buffer);
}
type Stamp = { at: number; signature: number };
type History = Record<string, Stamp>;
const repairKeyFor = (user: string) => "epsilon.offline.repairs." + user;
export function pendingRepairs(user: string) {
  try {
    const entries: unknown = JSON.parse(
      appStorage().getItem(repairKeyFor(user)) ?? "[]",
    );
    if (Array.isArray(entries))
      return new Set<string>(entries.filter((v) => typeof v === "string"));
  } catch {}
  return new Set<string>();
}
export function saveRepairs(user: string, repairs: Set<string>) {
  try {
    appStorage().setItem(repairKeyFor(user), JSON.stringify([...repairs]));
  } catch {}
}
const key = (user: string) => "epsilon.offline.verified." + user;

// Cache membership, not last-access time, determines whether a download needs a new check.
export function verificationHistory(user: string) {
  let history: History = {};
  try {
    history = JSON.parse(appStorage().getItem(key(user)) ?? "{}") ?? {};
  } catch {}
  return {
    due(row: Ready, now = Date.now()) {
      if (row.pending) return false;
      const last = history[row.id];
      return (
        !last ||
        last.signature !== row.signature ||
        !(now >= last.at && now - last.at < day)
      );
    },
    record(row: Ready, now = Date.now()) {
      if (row.signature === undefined) return;
      history[row.id] = { at: now, signature: row.signature };
      for (const [id, entry] of Object.entries(history))
        if (entry.at < now - day) delete history[id];
      try {
        appStorage().setItem(key(user), JSON.stringify(history));
      } catch {}
    },
  };
}

// Multiple engines may be running during a crossfade.
const sources = new Set<object>();
const events = new EventTarget();
export const performanceActive = () => sources.size > 0;
export function watchPerformance(listener: () => void) {
  events.addEventListener("change", listener);
  return () => events.removeEventListener("change", listener);
}
export function setPerforming(source: object, active: boolean) {
  const before = performanceActive();
  if (active) sources.add(source);
  else sources.delete(source);
  if (before !== performanceActive()) events.dispatchEvent(new Event("change"));
}
