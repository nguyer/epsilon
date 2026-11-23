import { t as tr } from "../i18n";
import { mediaUrl, type MediaReference } from "@church/slides-model";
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
    const video = document.createElement("video");
    let done = false;
    const finish = (value?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      video.onloadeddata = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
      value
        ? resolve(value)
        : reject(new Error(tr("Video preview unavailable")));
    };
    const timeout = setTimeout(() => finish(), 12000);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onloadeddata = () => {
      try {
        const canvas = document.createElement("canvas"),
          scale = Math.min(1, 640 / Math.max(1, video.videoWidth));
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) return finish();
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL("image/jpeg", 0.8));
      } catch {
        finish();
      }
    };
    video.onerror = () => finish();
    video.src = mediaUrl(media);
    video.load();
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
