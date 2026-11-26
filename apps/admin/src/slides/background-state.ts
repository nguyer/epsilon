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
export function requestBackground(
  current: BackgroundLayer[],
  next: BackgroundLayer,
  animate: boolean,
) {
  if (current.at(-1)?.key === next.key) return current;
  if (!animate) return [next];
  const visible = current.filter((layer) => layer.visible).at(-1);
  if (!visible) return [{ ...next, visible: true }];
  if (visible.key === next.key) return [visible];
  return [visible, next];
}
export function revealBackground(
  current: BackgroundLayer[],
  readyKey: string,
  targetKey: string,
) {
  if (readyKey !== targetKey) return current;
  if (current.at(-1)?.visible) return current;
  return current.map((layer) =>
    layer.key === readyKey ? { ...layer, visible: true } : layer,
  );
}
export function finishBackground(current: BackgroundLayer[], key: string) {
  return current.at(-1)?.key === key && current.at(-1)?.visible
    ? current.slice(-1)
    : current;
}
