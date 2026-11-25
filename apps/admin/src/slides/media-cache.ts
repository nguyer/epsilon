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
