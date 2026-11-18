import type { Room, OutputState } from "@church/slides-model";
export function serviceEntry(room: Room) {
  const live = room.live.data as OutputState | null;
  const item =
    room.items.find((item) => item.id === live?.itemId) ?? room.items[0];
  return {
    itemId: item?.id ?? "",
    preview: Math.max(
      0,
      item?.slides.findIndex((slide) => slide.id === live?.slideId) ?? 0,
    ),
  };
}
