import {
  googleFontFamily,
  resolvedFontWeight,
  type SlideStyle,
} from "@church/slides-model";
import { cachedAsset, transaction } from "./asset-store.js";

export function slideFont(
  style: Pick<SlideStyle, "font" | "bold" | "fontWeight" | "italic">,
) {
  const family = googleFontFamily(style.font);
  if (!family) return;
  return (
    "/api/slides/fonts/face?" +
    new URLSearchParams({
      family,
      weight: String(resolvedFontWeight(style)),
      italic: style.italic ? "1" : "0",
    })
  );
}

export const webFontName = (family: string) => "Presentation " + family;

export async function installSlideFont(url: string, blob: Blob) {
  const params = new URLSearchParams(url.split("?")[1]);
  const family = params.get("family");
  if (!family) return;
  const face = new FontFace(webFontName(family), await blob.arrayBuffer(), {
    weight: params.get("weight") ?? "400",
    style: params.get("italic") === "1" ? "italic" : "normal",
  });
  await face.load();
  document.fonts.add(face);
  return () => {
    document.fonts.delete(face);
  };
}

const pending = new Map<string, Promise<Blob | undefined>>();
export function readSlideFont(
  url: string,
  cacheOnly = false,
): Promise<Blob | undefined> {
  if (cacheOnly) return cachedAsset(url, 60_000).catch(() => undefined);
  let reading = pending.get(url);
  if (!reading) {
    const load = async () => {
      const cached = await cachedAsset(url, 60_000).catch(() => undefined);
      if (cached) return cached;
      const response = await fetch(url, {
        credentials: "omit",
        signal: AbortSignal.timeout(22000),
      });
      if (
        !response.ok ||
        !response.headers.get("content-type")?.startsWith("font/")
      )
        return;
      const blob = await response.blob();
      if (!blob.size) return;
      await transaction((store) => {
        store.put({ url, blob, accessed: Date.now() });
      }).catch(() => {});
      return blob;
    };
    const read = async () =>
      navigator.locks
        ? await navigator.locks.request(
            "epsilon-slide:" + url,
            { signal: AbortSignal.timeout(25000) },
            load,
          )
        : await load();
    reading = read()
      .catch(() => undefined)
      .finally(() => pending.delete(url));
    pending.set(url, reading);
  }
  return reading;
}
