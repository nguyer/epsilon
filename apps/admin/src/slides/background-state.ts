import type { MediaReference } from "@church/slides-model";
export type BackgroundLayer = {
  key: string;
  color: string;
  media?: MediaReference;
  visible: boolean;
};
export function requestBackground(
  current: BackgroundLayer[],
  next: BackgroundLayer,
  animate: boolean,
) {
  if (current.at(-1)?.key === next.key) return current;
  return animate
    ? [...current.filter((layer) => layer.visible).slice(-1), next]
    : [next];
}
export function revealBackground(
  current: BackgroundLayer[],
  readyKey: string,
  targetKey: string,
) {
  if (readyKey !== targetKey) return current;
  return current.map((layer) =>
    layer.key === readyKey ? { ...layer, visible: true } : layer,
  );
}
export function finishBackground(current: BackgroundLayer[], key: string) {
  return current.at(-1)?.key === key && current.at(-1)?.visible
    ? current.slice(-1)
    : current;
}
