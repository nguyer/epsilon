import { useEffect } from "react";
import { mediaUrl } from "@church/slides-model";
import { resolvedFontWeight, type SlideResources } from "@church/slides-model";
export function prioritizeSlideControl() {
  navigator.serviceWorker?.controller?.postMessage({
    type: "SLIDE_CONTROL_ACTIVE",
  });
}

export function usePresentationMedia(
  resources: SlideResources,
  serviceId: string,
) {
  // The manifest changes with the deck, not with every live cue or preview selection.
  const manifest = JSON.stringify({
    paths: [...new Set(resources.flatMap((item) => item.media.map(mediaUrl)))],
    fonts: [
      ...new Set(
        resources
          .filter((item) => item.style.font === "barlow")
          .map(
            ({ style }) =>
              `${resolvedFontWeight(style)}-${style.italic ? "italic" : "normal"}`,
          ),
      ),
    ],
  });
  useEffect(() => {
    const worker = navigator.serviceWorker;
    if (!worker) return;
    const { paths, fonts } = JSON.parse(manifest) as {
      paths: string[];
      fonts: string[];
    };
    const update = () =>
      worker.controller?.postMessage({
        type: "WARM_SLIDE_MEDIA",
        paths,
        fonts,
      });
    update();
    worker.addEventListener("controllerchange", update);
    window.addEventListener("online", update);
    return () => {
      worker.removeEventListener("controllerchange", update);
      window.removeEventListener("online", update);
      worker.controller?.postMessage({ type: "WARM_SLIDE_MEDIA", paths: [] });
    };
  }, [manifest, serviceId]);
}
