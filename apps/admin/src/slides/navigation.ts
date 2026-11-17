export type Direction = -1 | 1;
export type Cursor = {
  itemId: string;
  slideId: string | null;
  armed: Direction | null;
};
type Item = { id: string; slides: { id: string }[] };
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
export function arrowDirection(
  event: {
    key: string;
    repeat: boolean;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    defaultPrevented: boolean;
  },
  editing: boolean,
  typing: boolean,
): Direction | null {
  if (
    editing ||
    typing ||
    event.repeat ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return null;
  return event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : null;
}
