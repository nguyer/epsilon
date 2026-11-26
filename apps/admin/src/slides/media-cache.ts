import { t as tr } from "../i18n";
import {
  mediaUrl,
  mediaThumbnailUrl,
  type MediaReference,
} from "@church/slides-model";
import { cachedAsset, storeGeneratedThumbnail } from "./asset-store.js";

export function thumbnailDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error(tr("Video preview unavailable")));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
// One decode per asset, shared by every thumbnail. Bounded, with two decoders at a time.
export function createPosterCache<
  Media extends MediaReference = MediaReference,
>(
  load: (media: Media) => Promise<string>,
  limit = 48,
  keyFor = (media: Media) => media.id,
) {
  const entries = new Map<string, Promise<string>>();
  let running = 0;
  const pending: (() => void)[] = [];
  function pump() {
    while (running < 2 && pending.length) {
      running++;
      pending.shift()!();
    }
  }
  return {
    get(media: Media) {
      const key = keyFor(media);
      const cached = entries.get(key);
      if (cached) return cached;
      const value = new Promise<string>((resolve, reject) => {
        pending.push(() => {
          Promise.resolve()
            .then(() => load(media))
            .then(resolve, reject)
            .finally(() => {
              running--;
              pump();
            });
        });
      });
      entries.set(key, value);
      void value.catch(() => {
        if (entries.get(key) === value) entries.delete(key);
      });
      while (entries.size > limit) entries.delete(entries.keys().next().value!);
      pump();
      return value;
    },
  };
}
export const cachedPosters = createPosterCache(async (media) => {
  // A still already on disk must not wait behind a media download.
  const blob = await cachedAsset(mediaThumbnailUrl(media), 60_000);
  if (!blob?.size || !blob.type.startsWith("image/"))
    throw new Error(tr("Video preview unavailable"));
  return thumbnailDataUrl(blob);
});

function videoPoster(media: MediaReference): Promise<string> {
  const url = mediaThumbnailUrl(media);
  return new Promise((resolve, reject) => {
    const image = new Image();
    const finish = (success: boolean) => {
      clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
      success
        ? resolve(url)
        : reject(new Error(tr("Video preview unavailable")));
    };
    const timeout = setTimeout(() => finish(false), 30000);
    image.onload = () => finish(true);
    image.onerror = () => finish(false);
    image.src = url;
  });
}
export const posters = createPosterCache(videoPoster);
export const videoStills = createPosterCache(
  (media: MediaReference & { source: string }) =>
    new Promise<string>((resolve, reject) => {
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      const timeout = setTimeout(finish, 8000);
      function stop() {
        clearTimeout(timeout);
        video.onloadeddata = null;
        video.onerror = null;
        disposeVideo(video);
      }
      function finish() {
        stop();
        reject(new Error(tr("Video preview unavailable")));
      }
      video.onerror = () => finish();
      video.onloadeddata = () => {
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(480, video.videoWidth);
        canvas.height = Math.round(
          (video.videoHeight * canvas.width) / video.videoWidth,
        );
        const context = canvas.getContext("2d");
        if (!canvas.width || !canvas.height || !context) return finish();
        try {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          stop();
          canvas.toBlob(
            (blob) => {
              if (!blob) return finish();
              void storeGeneratedThumbnail(
                mediaThumbnailUrl(media),
                mediaUrl(media),
                blob,
              ).catch(() => {});
              void thumbnailDataUrl(blob).then(resolve, reject);
            },
            "image/jpeg",
            0.8,
          );
        } catch {
          finish();
        }
      };
      video.src = media.source;
      video.load();
    }),
  48,
  (media) => media.source,
);
function disposeVideo(video: HTMLVideoElement) {
  video.pause();
  video.removeAttribute("src");
  video.load();
}
function newVideo(media: MediaReference, source: string) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const started = performance.now();
  video.addEventListener(
    "loadeddata",
    () => {
      performance.clearMeasures(`slides:video-ready:${media.id}`);
      performance.measure(`slides:video-ready:${media.id}`, {
        start: started,
        end: performance.now(),
      });
    },
    { once: true },
  );
  video.src = source;
  video.load();
  return video;
}
// Keep recently displayed backgrounds ready to resume. Detached players are
// paused, never shared by two live canvases, and bounded on mobile.
const recentBackgrounds = new Map<
  string,
  {
    video: HTMLVideoElement;
    timer: ReturnType<typeof setTimeout>;
  }
>();
function discardBackground(id: string) {
  const entry = recentBackgrounds.get(id);
  if (!entry) return;
  recentBackgrounds.delete(id);
  clearTimeout(entry.timer);
  disposeVideo(entry.video);
}

export function acquireVideo(
  media: MediaReference,
  background = false,
  source = mediaUrl(media),
) {
  const entry = background ? recentBackgrounds.get(source) : undefined;
  if (!entry) return newVideo(media, source);
  if (entry.video.error) {
    discardBackground(source);
    return newVideo(media, source);
  }
  recentBackgrounds.delete(source);
  clearTimeout(entry.timer);
  return entry.video;
}

export function releaseVideo(
  media: MediaReference,
  video: HTMLVideoElement,
  background = false,
  source = mediaUrl(media),
) {
  if (!background || video.error || video.readyState < 2) {
    disposeVideo(video);
    return;
  }
  video.pause();
  discardBackground(source);
  recentBackgrounds.set(source, {
    video,
    timer: setTimeout(() => discardBackground(source), 120_000),
  });
  if (recentBackgrounds.size > 2) {
    const oldest = recentBackgrounds.keys().next().value;
    if (oldest !== undefined) discardBackground(oldest);
  }
}
