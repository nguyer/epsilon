export type MediaItem = { id: string; kind: string; name: string };
export const mediaKey = (item: Pick<MediaItem, "id" | "kind">) =>
  `${item.kind}:${item.id}`;
export function selectMedia(
  keys: string[],
  selected: Set<string>,
  key: string,
  anchor: string | null,
  extend: boolean,
  toggle: boolean,
) {
  if (extend && anchor && keys.includes(anchor)) {
    const a = keys.indexOf(anchor),
      b = keys.indexOf(key);
    return new Set([
      ...(toggle ? selected : []),
      ...keys.slice(Math.min(a, b), Math.max(a, b) + 1),
    ]);
  }
  if (toggle) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  }
  return new Set([key]);
}
export function validMediaDestination(
  items: MediaItem[],
  folderId: string | null,
  folders: { id: string; parentId: string | null }[],
) {
  const moving = new Set(
      items.filter((i) => i.kind === "folder").map((i) => i.id),
    ),
    visited = new Set<string>();
  let cursor = folderId;
  while (cursor) {
    if (moving.has(cursor) || visited.has(cursor)) return false;
    visited.add(cursor);
    cursor = folders.find((f) => f.id === cursor)?.parentId ?? null;
  }
  return true;
}
