import type { Room } from "@church/slides-model";
// Live position belongs to the presenter, never to a shared or cached room.
export function serviceEntry(room: Room) {
  return { itemId: room.items[0]?.id ?? "", preview: 0 };
}
