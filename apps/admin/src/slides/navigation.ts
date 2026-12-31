export type Direction = -1 | 1;
export type Cursor = {
  itemId: string;
  slideId: string | null;
  armed: Direction | null;
};
type Item = { id: string; slides: { id: string }[] };
// The overview is an editing selection. Only an explicit boundary cue may
// supersede a valid live slide, including while the screen is black.
export function liveCursor(
  items: Item[],
  live: { itemId: string | null; slideId: string | null },
  fallback: Cursor,
): Cursor {
  if (
    fallback.armed &&
    items.some(
      (i) =>
        i.id === fallback.itemId &&
        (fallback.slideId === null
          ? !i.slides.length
          : i.slides.some((s) => s.id === fallback.slideId)),
    )
  )
    return fallback;
  const current = items.find((i) => i.id === live.itemId);
  if (current?.slides.some((s) => s.id === live.slideId))
    return { itemId: current.id, slideId: live.slideId, armed: null };
  const first = items.find((i) => i.id === fallback.itemId)?.slides[0];
  return {
    itemId: fallback.itemId,
    slideId: first?.id ?? null,
    armed: first ? 1 : null,
  };
}

/** Within an item, arrows show the adjacent slide. Crossing an item boundary
 * only cues it; the next press in the same direction shows the cued slide. */
export function moveSlide(
  items: Item[],
  cursor: Cursor,
  direction: Direction,
): (Cursor & { show: boolean }) | null {
  const index = items.findIndex((item) => item.id === cursor.itemId);
  if (index < 0) return null;
  const item = items[index];
  const slideIndex = item.slides.findIndex(
    (slide) => slide.id === cursor.slideId,
  );
  if (slideIndex >= 0 && cursor.armed === direction)
    return { ...cursor, armed: null, show: true };
  const adjacent = slideIndex + direction;
  if (slideIndex >= 0 && adjacent >= 0 && adjacent < item.slides.length)
    return {
      itemId: item.id,
      slideId: item.slides[adjacent].id,
      armed: null,
      show: true,
    };
  const next = items[index + direction];
  if (!next) return null;
  const slide = direction === 1 ? next.slides[0] : next.slides.at(-1);
  return {
    itemId: next.id,
    slideId: slide?.id ?? null,
    armed: direction,
    show: false,
  };
}
type PresentationKeyEvent = {
  key: string;
  repeat: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  defaultPrevented: boolean;
};
export type PresentationKey = Direction | "exit-loop" | "black";

export function presentationKey(
  event: PresentationKeyEvent,
  blocked: boolean,
  typing: boolean,
): PresentationKey | null {
  if (
    blocked ||
    typing ||
    event.repeat ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return null;
  switch (event.key) {
    case "ArrowRight":
      return 1;
    case "ArrowLeft":
      return -1;
    case "Enter":
      return "exit-loop";
    case "Escape":
      return "black";
    default:
      return null;
  }
}

export function arrowDirection(
  event: PresentationKeyEvent,
  editing: boolean,
  typing: boolean,
): Direction | null {
  const key = presentationKey(event, editing, typing);
  return key === 1 || key === -1 ? key : null;
}

export function loopKeys(dispatch: (key: PresentationKey) => void) {
  let pending: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(pending);
    pending = undefined;
  }
  return {
    cancel,
    handle(key: PresentationKey, looping: boolean) {
      if (key === 1 && looping) {
        if (pending === undefined) {
          pending = setTimeout(() => {
            pending = undefined;
            dispatch(1);
          }, 300);
          return;
        }
        cancel();
        dispatch("exit-loop");
        return;
      }
      cancel();
      if (key !== "exit-loop" || looping) dispatch(key);
    },
  };
}
