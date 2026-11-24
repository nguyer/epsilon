import { t as tr } from "../i18n";
import {
  mediaUrl,
  mediaThumbnailUrl,
  type MediaReference,
} from "@church/slides-model";
// One decode per asset, shared by every thumbnail. Bounded, with two decoders at a time.
export function createPosterCache(
  load: (media: MediaReference) => Promise<string>,
  limit = 48,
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
    get(media: MediaReference) {
      const cached = entries.get(media.id);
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
      entries.set(media.id, value);
      void value.catch(() => {
        if (entries.get(media.id) === value) entries.delete(media.id);
      });
      while (entries.size > limit) entries.delete(entries.keys().next().value!);
      pump();
      return value;
    },
  };
}
function videoPoster(media: MediaReference): Promise<string> {
  return new Promise((resolve, reject) => {
    const image = new Image(),
      url = mediaThumbnailUrl(media);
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
export function warmMedia(media: MediaReference) {
  if (media.kind === "video") void posters.get(media).catch(() => {});
  else {
    const image = new Image();
    image.src = mediaUrl(media);
  }
}

const prepared = new Map<string, HTMLVideoElement>();
let wanted = new Set<string>();
const active = new Map<string, number>();
const images = new Map<string, HTMLImageElement>();
function disposeVideo(video: HTMLVideoElement) {
  video.pause();
  video.removeAttribute("src");
  video.load();
}
export function clearPreparedMedia() {
  wanted.clear();
  for (const video of prepared.values()) disposeVideo(video);
  prepared.clear();
  images.clear();
}
function newVideo(media: MediaReference) {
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
  video.src = mediaUrl(media);
  video.load();
  return video;
}
export function prepareMedia(media: MediaReference[]) {
  const nearby = media.slice(0, 3);
  wanted = new Set(nearby.filter((m) => m.kind === "video").map((m) => m.id));
  for (const [id, video] of prepared)
    if (!wanted.has(id)) {
      disposeVideo(video);
      prepared.delete(id);
    }
  for (const asset of nearby) {
    if (asset.kind === "video") {
      if (!prepared.has(asset.id) && !active.has(asset.id))
        prepared.set(asset.id, newVideo(asset));
    } else if (!images.has(asset.id)) {
      const image = new Image();
      image.src = mediaUrl(asset);
      void image.decode?.().catch(() => {});
      images.set(asset.id, image);
      while (images.size > 12) images.delete(images.keys().next().value!);
    }
  }
}
export function acquireVideo(media: MediaReference) {
  const cached = prepared.get(media.id);
  const video = cached && !cached.error ? cached : newVideo(media);
  if (cached && cached !== video) disposeVideo(cached);
  prepared.delete(media.id);
  active.set(media.id, (active.get(media.id) ?? 0) + 1);
  return video;
}
export function releaseVideo(media: MediaReference, video: HTMLVideoElement) {
  const count = (active.get(media.id) ?? 1) - 1;
  if (count) active.set(media.id, count);
  else active.delete(media.id);
  video.pause();
  video.muted = true;
  if (
    !video.error &&
    wanted.has(media.id) &&
    !prepared.has(media.id) &&
    prepared.size < 3
  ) {
    try {
      video.currentTime = 0;
    } catch {
      /* A failed/unfinished load may not be seekable. */
    }
    prepared.set(media.id, video);
  } else disposeVideo(video);
}
