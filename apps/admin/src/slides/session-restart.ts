import type { Room } from "@church/slides-model";
import { uuid, validTicket, type Ticket, type Admission } from "./handoff";
import { recoveryWindow } from "./local-recovery";
import { isOutputId } from "./controller-roster";
import type { Frame } from "./local-share";

export const restartKey = "epsilon.slides.restart.v1";
type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type ConnectionSnapshot =
  | {
      role: "host";
      host: string;
      grants: (Admission & { expires: number })[];
      successor?: Ticket;
      backupGrant?: string;
      promoted: boolean;
    }
  | { role: "controller"; ticket: Ticket; fallback?: Ticket; output?: string };
export type Restart = {
  user: string;
  service: string;
  title: string;
  saved: number;
  connection: ConnectionSnapshot;
  frame?: Frame;
  deck?: Room;
};
export function readRestart(
  storage: StoragePort,
  user: string,
  now = Date.now(),
): Restart | undefined {
  try {
    const row = JSON.parse(
      storage.getItem(restartKey) ?? "null",
    ) as Restart | null;
    if (!row || row.user !== user) return;
    const c = row.connection;
    if (
      !Number.isFinite(row.saved) ||
      row.saved > now ||
      now - row.saved >= recoveryWindow ||
      !row.service ||
      typeof row.service !== "string" ||
      typeof row.title !== "string" ||
      !c
    )
      throw Error();
    if (c.role === "host") {
      const frame = row.frame;
      if (
        !frame?.live?.style ||
        typeof frame.live.text !== "string" ||
        typeof frame.live.blank !== "boolean" ||
        !Number.isSafeInteger(frame.preview) ||
        frame.preview < 0 ||
        typeof frame.itemId !== "string" ||
        !Array.isArray(c.grants) ||
        c.grants.length > 24 ||
        !uuid(c.host) ||
        typeof c.promoted !== "boolean" ||
        (c.backupGrant !== undefined && !uuid(c.backupGrant)) ||
        (!c.promoted && !!row.deck) ||
        !c.grants.every(
          (g) =>
            g &&
            validTicket({ ...g, host: c.host }) &&
            Number.isFinite(g.expires) &&
            g.expires <= row.saved + recoveryWindow,
        ) ||
        (c.successor && !validTicket(c.successor)) ||
        (c.promoted &&
          (row.deck?.service?.id !== row.service ||
            !Array.isArray(row.deck.items)))
      )
        throw Error();
    } else if (
      c.role !== "controller" ||
      !validTicket(c.ticket) ||
      (c.fallback && !validTicket(c.fallback)) ||
      (c.output !== undefined && !isOutputId(c.output))
    )
      throw Error();
    return row;
  } catch {
    try {
      storage.removeItem(restartKey);
    } catch {}
    return;
  }
}
// Never replay a cue removed from the service while this device was asleep.
export function matchesFrame(frame: Frame, room: Room) {
  const { itemId, slideId } = frame.live;
  return (
    !slideId ||
    room.items.some(
      (item) =>
        item.id === itemId && item.slides.some((slide) => slide.id === slideId),
    )
  );
}
export function saveRestart(storage: StoragePort, row: Restart) {
  try {
    storage.setItem(restartKey, JSON.stringify(row));
    return true;
  } catch {
    try {
      storage.removeItem(restartKey);
    } catch {}
    return false;
  }
}

export type RecoveredShare = {
  recovered: true;
  active: false;
  session: string;
  resources: Map<string, Blob>;
  collaboration?: undefined;
};
