import { appNavigationEvent, writeRoute } from "../routes";
import type { Room } from "@church/slides-model";
export type ThemeReturn = {
  serviceId: string;
  itemId: string;
  slide: number;
  view?: "controller";
};
export function themeReturnParams(context?: ThemeReturn | null) {
  return {
    returnService: context?.serviceId,
    returnItem: context?.itemId,
    returnSlide: context?.slide,
    returnView: context?.view,
  };
}
export function isThemeRoute(path: string) {
  return /^\/slides\/themes(?:[/?]|$)/.test(path);
}

export function writeThemeRoute(
  id: string | undefined,
  context?: ThemeReturn | null,
  mode: "replace" | "push" = "replace",
) {
  writeRoute(
    id ? `/slides/themes/${id}` : "/slides/themes",
    themeReturnParams(context),
    mode,
  );
  history.replaceState({ ...history.state, slidesThemeManager: true }, "");
  if (mode === "push")
    window.dispatchEvent(new CustomEvent(appNavigationEvent));
}

export function readThemeReturn(url: URL): ThemeReturn | null {
  if (!isThemeRoute(url.pathname)) return null;
  const serviceId = url.searchParams.get("returnService") ?? "",
    itemId = url.searchParams.get("returnItem") ?? "",
    uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const view = url.searchParams.get("returnView");
  if (
    !uuid.test(serviceId) ||
    ((itemId || view !== "controller") && !uuid.test(itemId))
  )
    return null;
  const slide = Number(url.searchParams.get("returnSlide"));
  return {
    serviceId,
    itemId,
    slide: Number.isInteger(slide) && slide >= 0 ? slide : 0,
    ...(view === "controller" ? { view } : {}),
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
