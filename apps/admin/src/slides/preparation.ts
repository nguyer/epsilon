import {
  resolvedFontWeight,
  type SlideResources,
  type SlideStyle,
  type MediaReference,
} from "@church/slides-model";
// Current item, then upcoming distinct resources, with a hard bound on video decoders.
export function upcomingMedia(
  resources: SlideResources,
  itemId: string | null,
  mediaId?: string,
) {
  const start = Math.max(
    0,
    resources.findIndex((item) => item.id === itemId),
  );
  const found = new Map<string, MediaReference>();
  for (const item of resources.slice(start)) {
    const current =
      item.id === itemId && mediaId
        ? item.media.findIndex((m) => m.id === mediaId)
        : 0;
    for (const media of item.media.slice(Math.max(0, current)))
      if (!found.has(media.id)) found.set(media.id, media);
    if (found.size >= 3) break;
  }
  return [...found.values()].slice(0, 3);
}
const loadingFonts = new Set<string>();
export function prepareFonts(styles: SlideStyle[]) {
  const fonts = new Set(
    styles
      .filter((s) => s.font === "barlow")
      .map(
        (s) =>
          `${s.italic ? "italic" : "normal"} ${resolvedFontWeight(s)} 56px Barlow`,
      ),
  );
  for (const font of fonts) {
    if (loadingFonts.has(font) || !document.fonts) continue;
    loadingFonts.add(font);
    const started = performance.now();
    void document.fonts
      .load(font)
      .then(() => {
        performance.measure(`slides:font-ready:${font}`, {
          start: started,
          end: performance.now(),
        });
      })
      .catch(() => {
        loadingFonts.delete(font);
      });
  }
}
