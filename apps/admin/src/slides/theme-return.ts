import type { Room } from "@church/slides-model";
export type ThemeReturn = { serviceId: string; itemId: string; slide: number };
export function readThemeReturn(url: URL): ThemeReturn | null {
  if (!url.pathname.startsWith("/slides/themes")) return null;
  const serviceId = url.searchParams.get("returnService") ?? "",
    itemId = url.searchParams.get("returnItem") ?? "",
    uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(serviceId) || !uuid.test(itemId)) return null;
  const slide = Number(url.searchParams.get("returnSlide"));
  return {
    serviceId,
    itemId,
    slide: Number.isInteger(slide) && slide >= 0 ? slide : 0,
  };
}
export function themeReturnItem(
  room: Room | null,
  context: ThemeReturn | null,
) {
  return context &&
    room?.service.id === context.serviceId &&
    !room.service.archivedAt
    ? room.items.find((item) => item.id === context.itemId)
    : undefined;
}
