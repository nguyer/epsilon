import { automationTarget, type AutomationReason } from "@church/slides-model";
import type { Command, Remote } from "./LocalControl";
import { localCue } from "./offline-presentation";
import { liveCursor, moveSlide } from "./navigation";

// A transferred deck stays isolated from this device's editable service.
// Reuse the normal slide cursor and cue logic without writing to the server.
export function advanceShared(
  current: Remote | null,
  command: Command | AutomationReason,
): Remote | null {
  if (!current?.presenter) return current;
  const { room, frame } = current;
  const { live } = frame;
  let next = live,
    itemId = frame.itemId,
    preview = frame.preview,
    armed = current.armed;
  function select(
    id: string,
    slideId?: string,
    take = false,
    scheduledAt?: number,
  ) {
    const item = room.items.find((i) => i.id === id);
    if (!item) return;
    const index =
      slideId === undefined
        ? 0
        : item.slides.findIndex((s) => s.id === slideId);
    if (index < 0) return;
    itemId = id;
    preview = index;
    armed = null;
    if (take && slideId)
      next =
        localCue(room, live, { itemId, slideId }, scheduledAt, true) ?? live;
  }
  if (typeof command === "object")
    select(command.itemId, command.slideId, command.take);
  else if (command === "next" || command === "previous") {
    const slideId =
      room.items.find((i) => i.id === itemId)?.slides[preview]?.id ?? null;
    const move = moveSlide(
      room.items,
      liveCursor(room.items, live, { itemId, slideId, armed: armed ?? null }),
      command === "next" ? 1 : -1,
    );
    if (!move) return current;
    select(move.itemId, move.slideId ?? undefined, move.show);
    armed = move.armed;
  } else if (command === "blank" || command === "restore") {
    next =
      localCue(
        room,
        live,
        { blank: command === "blank", itemId },
        undefined,
        true,
      ) ?? live;
  } else {
    const target = automationTarget(room, live, command);
    if (!target) return current;
    if ("slideId" in target)
      select(
        target.itemId,
        target.slideId,
        true,
        command === "timer" ? live.automation?.at : undefined,
      );
    else next = localCue(room, live, target, undefined, true) ?? live;
  }
  return {
    ...current,
    armed,
    frame: { itemId, preview, live: next, paused: false },
  };
}

// A disconnected screen can follow the last published timeline, but it never
// gains control or sends the predicted cue back to the session.
export function continueTimeline(
  current: Remote | null,
  reason: "timer" | "video",
  expected: Remote["frame"]["live"],
) {
  if (
    !current ||
    current.presenter ||
    !current.frame.paused ||
    current.share.active ||
    current.frame.live !== expected ||
    expected.blank
  )
    return current;
  const next = advanceShared({ ...current, presenter: true }, reason);
  if (!next || next.frame.live === expected) return current;
  return { ...current, frame: { ...current.frame, live: next.frame.live } };
}
