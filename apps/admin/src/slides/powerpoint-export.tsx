import { t as tr } from "../i18n";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { mediaUrl, type Room, type SlideMedia } from "@church/slides-model";
import { SlideCanvas } from "./SlideCanvas";
import { PresentationAssets } from "./preparation";
import {
  installSlideFont,
  readSlideFont,
  slideFont,
} from "./presentation-font";
import { powerPointSlides, powerPointFilename } from "./powerpoint-model";
import {
  powerPointDeck,
  type PowerPointImage,
  type PowerPointTextLayout,
} from "./powerpoint-deck";

function wait<T>(
  work: Promise<T>,
  signal: AbortSignal,
  label: string,
): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => finish(signal.reason);
    const timer = setTimeout(
      () =>
        finish(
          new Error(
            tr("{v0} timed out. Please try exporting again.", { v0: label }),
          ),
        ),
      30000,
    );
    let settled = false;
    const finish = (error: unknown, value?: T) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(value!);
    };
    signal.addEventListener("abort", abort, { once: true });
    work.then(
      (value) => finish(null, value),
      (error) => finish(error),
    );
  });
}
async function imageAsset(
  media: SlideMedia,
  signal: AbortSignal,
  resources?: ReadonlyMap<string, Blob>,
): Promise<PowerPointImage> {
  if (media.kind === "pdf") {
    const { renderSlidePdf } = await import("./pdf-slide");
    const canvas = await renderSlidePdf(
      resources?.get(mediaUrl(media)) ?? mediaUrl(media),
      media.page,
      1920,
      signal,
    );
    return {
      data: canvas.toDataURL("image/png"),
      width: canvas.width,
      height: canvas.height,
    };
  }
  const local = resources?.get(mediaUrl(media));
  const response = local
    ? new Response(local)
    : await fetch(mediaUrl(media), {
        signal,
        credentials: "same-origin",
      });
  if (!response.ok)
    throw new Error(
      tr("An image could not be downloaded for the PowerPoint export."),
    );
  const blob = await response.blob(),
    url = URL.createObjectURL(blob),
    image = new Image();
  image.src = url;
  try {
    await wait(image.decode(), signal, tr("Image loading"));
    signal.throwIfAborted();
    const width = image.naturalWidth,
      height = image.naturalHeight;
    if (!width || !height)
      throw new Error(tr("An export image has no usable dimensions."));
    let data: string;
    if (blob.type === "image/png" || blob.type === "image/jpeg") {
      data = await wait(
        new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        }),
        signal,
        tr("Image preparation"),
      );
    } else {
      // PowerPoint compatibility: SVG/GIF/WebP are embedded as standalone PNGs,
      // retaining alpha transparency and leaving slide text fully editable.
      const canvas = document.createElement("canvas"),
        scale = Math.min(1, 2048 / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas
        .getContext("2d")!
        .drawImage(image, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL("image/png");
    }
    return { data, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
const frame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
export async function exportPowerPoint(
  room: Room,
  signal: AbortSignal,
  progress: (done: number, total: number, title: string) => void,
  resources?: ReadonlyMap<string, Blob>,
) {
  const slides = powerPointSlides(room);
  if (!slides.length)
    throw new Error(tr("This service has no slides to export."));
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: "-20000px",
    top: "0",
    width: "1280px",
    height: "720px",
    pointerEvents: "none",
  });
  document.body.append(host);
  const root = createRoot(host),
    deck = powerPointDeck(room.service.title);
  const assets = new Map<string, Promise<PowerPointImage>>();
  const fonts = new Map<string, (() => void) | undefined>();
  const presentationAssets = { ready: new Map(), cacheOnly: false };
  const asset = (media?: SlideMedia) => {
    if (!media) return Promise.resolve(undefined);
    const key = media.kind === "pdf" ? media.id + ":" + media.page : media.id;
    let promise = assets.get(key);
    if (!promise) {
      promise = imageAsset(media, signal, resources);
      assets.set(key, promise);
    }
    return promise;
  };
  try {
    for (const [index, slide] of slides.entries()) {
      signal.throwIfAborted();
      progress(index, slides.length, slide.title);
      const font = slideFont(slide.style);
      if (slide.text && font && !fonts.has(font)) {
        const blob = await wait(
          resources?.has(font)
            ? Promise.resolve(resources.get(font))
            : readSlideFont(font),
          signal,
          tr("Font loading"),
        );
        const release =
          blob && (await installSlideFont(font, blob).catch(() => undefined));
        fonts.set(font, release);
      }
      flushSync(() =>
        root.render(
          <PresentationAssets.Provider value={presentationAssets}>
            <SlideCanvas
              key={index}
              text={slide.text}
              reference={slide.reference}
              bounds={!slide.media ? slide.bounds : undefined}
              style={{ ...slide.style, backgroundMedia: undefined }}
              label={tr("PowerPoint slide")}
            />
          </PresentationAssets.Provider>,
        ),
      );
      await wait(document.fonts.ready, signal, tr("Font loading"));
      const node = host.querySelector<HTMLElement>(".slide-canvas")!;
      node.style.borderRadius = "0";
      await wait(frame().then(frame), signal, tr("Slide layout"));
      const textLayout = node.querySelector<HTMLElement>(".slide-text-layout"),
        span = textLayout?.querySelector(":scope > span"),
        reference = textLayout?.querySelector(".scripture-reference span");
      let metrics: PowerPointTextLayout | undefined;
      if (textLayout && span) {
        const origin = node.getBoundingClientRect(),
          box = textLayout.getBoundingClientRect();
        metrics = {
          fontSize: parseFloat(getComputedStyle(textLayout).fontSize),
          x: box.left - origin.left,
          y: box.top - origin.top,
          width: box.width,
          height: box.height,
          ...(reference && {
            referenceY: reference.getBoundingClientRect().top - origin.top,
          }),
          backgrounds: [...span.getClientRects()].map((rect) => ({
            x: rect.left - origin.left,
            y: rect.top - origin.top,
            width: rect.width,
            height: rect.height,
          })),
        };
      }
      const [background, content] = await Promise.all([
        asset(slide.style.backgroundMedia),
        asset(slide.media),
      ]);
      signal.throwIfAborted();
      deck.add(slide, { background, content }, metrics);
      progress(index + 1, slides.length, slide.title);
    }
    const blob = await wait(deck.blob(), signal, tr("PowerPoint creation"));
    signal.throwIfAborted();
    const url = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = url;
    link.download = powerPointFilename(room.service.title);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } finally {
    root.unmount();
    for (const release of fonts.values()) release?.();
    host.remove();
  }
}
