import type { MediaReference } from "@church/slides-model";
export type BackgroundLayer = {
  key: string;
  color: string;
  media?: MediaReference;
  visible: boolean;
  fadeMs?: number;
  sequential?: boolean;
  blackout?: boolean;
};
export function requestBackground<Layer extends BackgroundLayer>(
  current: Layer[],
  next: Layer,
  animate: boolean,
) {
  if (current.at(-1)?.key === next.key) return current;
  if (!animate) return [next];
  const visible = current.filter((layer) => layer.visible).at(-1);
  if (!visible) return [{ ...next, visible: true }];
  if (visible.key === next.key) return [visible];
  return [visible, next];
}
export function revealBackground<Layer extends BackgroundLayer>(
  current: Layer[],
  readyKey: string,
  targetKey: string,
) {
  if (readyKey !== targetKey) return current;
  if (current.at(-1)?.visible) return current;
  return current.map((layer) =>
    layer.key === readyKey ? { ...layer, visible: true } : layer,
  );
}
export function finishBackground<Layer extends BackgroundLayer>(
  current: Layer[],
  key: string,
) {
  return current.at(-1)?.key === key && current.at(-1)?.visible
    ? current.slice(-1)
    : current;
}
