import { createContext, useEffect, useRef, useState } from "react";
import {
  mediaUrl,
  mediaThumbnailUrl,
  resolvedFontWeight,
  type SlideMedia,
  type SlideResources,
  type SlideStyle,
} from "@church/slides-model";

import { cachedAsset, cachedAssetRecord } from "./asset-store.js";
import { thumbnailDataUrl } from "./media-cache";
import { assetLease } from "./asset-lease";

const fontFiles = import.meta.glob<string>(
  // Exclude latin-ext: those files omit the standard Latin glyphs.
  "/node_modules/@fontsource/barlow/files/barlow-latin-[1-9]00-{normal,italic}.woff2",
  { eager: true, query: "?url&no-inline", import: "default" },
);
const fonts = new Map(
  Object.entries(fontFiles).map(([name, url]) => [
    name.match(/(\d{3}-(?:normal|italic))\.woff2$/)?.[1],
    url,
  ]),
);
export const preparedBarlow = '"Presentation Barlow", Arial, sans-serif';
export function slideFont(style: SlideStyle) {
  if (style.font !== "barlow") return undefined;
  return fonts.get(
    `${resolvedFontWeight(style)}-${style.italic ? "italic" : "normal"}`,
  );
}

type Frame = { style: SlideStyle; media?: SlideMedia };
function frameMedia(frame?: Frame) {
  if (!frame) return [];
  return [
    frame.media?.kind === "video" ? undefined : frame.style.backgroundMedia,
    frame.media,
  ].filter((value): value is SlideMedia => !!value);
}

type Asset = { url: string; kind: "font" | "media"; urgent: boolean };
export type ReadyAsset = {
  source?: string;
  localSource?: string;
  pdfData?: Blob;
  networkSource?: string;
  loadLocal?: () => Promise<string | undefined>;
  release?: () => void;
  retain?: () => () => void;
};
type AssetResult = {
  url: string;
  blob?: Blob;
  stored?: boolean;
  video?: boolean;
  version?: string;
};

function cachedVideoSource(url: string, version?: string): ReadyAsset {
  const renderedUrl =
    url +
    "?slides-cache=1" +
    (version ? "&v=" + encodeURIComponent(version) : "");
  let fallback: Promise<string | undefined> | undefined;
  let objectUrl: string | undefined;
  let released = false;
  return {
    source: renderedUrl,
    networkSource: url,
    loadLocal() {
      fallback ??= cachedAssetRecord(url)
        .then((entry) => {
          if (released || !entry?.blob.size || entry.version !== version)
            return;
          objectUrl = URL.createObjectURL(entry.blob);
          return objectUrl;
        })
        .catch(() => undefined);
      return fallback;
    },
    release() {
      released = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
  };
}
type ReadyAssets = ReadonlyMap<string, ReadyAsset>;
export const PresentationAssets = createContext<{
  ready: ReadyAssets;
  cacheOnly: boolean;
} | null>(null);

export function usePresentationMedia(
  resources: SlideResources,
  frame?: Frame,
  centerStyle?: SlideStyle,
  cacheOnly = false,
  paused = false,
  streamUncached = false,
) {
  const frameFont = frame && slideFont(frame.style);
  const centerFont = centerStyle && slideFont(centerStyle);
  const currentMedia = frameMedia(frame);
  const assets = new Map<string, Asset>();
  function add(url: string | undefined, kind: Asset["kind"], urgent = false) {
    if (url && !assets.has(url)) assets.set(url, { url, kind, urgent });
  }
  add(frameFont, "font", true);
  add(centerFont, "font", true);
  for (const media of currentMedia) add(mediaUrl(media), "media", true);
  for (const media of currentMedia) {
    if (media.kind === "video") add(mediaThumbnailUrl(media), "media");
  }
  for (const item of resources) {
    add(slideFont(item.style), "font");
    for (const media of item.media) {
      add(mediaUrl(media), "media");
      if (media.kind === "video") add(mediaThumbnailUrl(media), "media");
    }
  }
  const manifest = JSON.stringify([...assets.values()]);
  const [ready, setReady] = useState<ReadyAssets>(() => new Map());
  const [partial, setPartial] = useState<{ url: string; fraction: number }>();
  const worker = useRef<Worker | null>(null);
  const owned = useRef(new Map<string, ReadyAsset>());
  const wanted = useRef(new Map<string, Asset>());
  function canReceive(url: string, downloaded: boolean) {
    const existing = owned.current.get(url);
    return (
      !existing ||
      (downloaded &&
        !existing.localSource &&
        !existing.pdfData &&
        !existing.loadLocal &&
        existing.source === url)
    );
  }
  async function receive({ url, blob, stored, video, version }: AssetResult) {
    const asset = wanted.current.get(url);
    const ranged = !!stored && !!video && !blob;
    const downloaded = ranged || !!blob;
    if (!asset || !canReceive(url, downloaded)) return;
    let entry: ReadyAsset = { source: url };
    if (ranged) {
      entry = cachedVideoSource(url, version);
    } else if (
      blob &&
      url.endsWith("/thumbnail") &&
      blob.type.startsWith("image/")
    ) {
      // A still can outlive the active service. Its URL must survive releasing media.
      const still = await thumbnailDataUrl(blob).catch(() => undefined);
      if (still) entry = { source: still, localSource: still };
    } else if (blob?.type.split(";")[0] === "application/pdf") {
      entry = { source: url, pdfData: blob };
    } else if (blob && asset.kind === "media") {
      const localSource = URL.createObjectURL(blob);
      entry = {
        source: localSource,
        localSource,
        networkSource: url,
        release: () => URL.revokeObjectURL(localSource),
      };
    } else if (blob) {
      const face = [...fonts.entries()].find(([, value]) => value === url)?.[0];
      if (face) {
        const [weight, style] = face.split("-");
        const fontUrl = URL.createObjectURL(blob);
        const rule = document.createElement("style");
        rule.textContent = `@font-face {
          font-family: "Presentation Barlow";
          src: url("${fontUrl}") format("woff2");
          font-weight: ${weight};
          font-style: ${style};
        }`;
        document.head.append(rule);
        const release = () => {
          rule.remove();
          URL.revokeObjectURL(fontUrl);
        };
        try {
          const faces = await document.fonts.load(
            `${style} ${weight} 16px "Presentation Barlow"`,
          );
          if (faces.length && faces.every((font) => font.status === "loaded")) {
            entry = { source: preparedBarlow, release };
          } else release();
        } catch {
          release();
        }
      }
    }
    if (asset.kind === "font" && entry.source === url) {
      const face = [...fonts.entries()]
        .find(([, value]) => value === url)?.[0]
        ?.split("-");
      if (face) {
        const [weight, style] = face;
        await document.fonts
          .load(`${style} ${weight} 16px Barlow`)
          .catch(() => {});
      }
    }
    if (!wanted.current.has(url) || !canReceive(url, downloaded)) {
      entry.release?.();
      return;
    }
    owned.current.set(
      url,
      entry.release ? { ...entry, ...assetLease(entry.release) } : entry,
    );
    setReady(new Map(owned.current));
  }
  function useCachedAsset(url: string) {
    void cachedAsset(url)
      .catch(() => undefined)
      .then((blob) => receive({ url, blob, stored: !!blob }));
  }
  useEffect(() => {
    if (paused) return;
    function fallback() {
      for (const url of wanted.current.keys()) useCachedAsset(url);
    }
    try {
      const instance = new Worker(
        new URL("./asset-worker.js", import.meta.url),
        { type: "module" },
      );
      worker.current = instance;
      instance.onmessage = ({ data }) => {
        if (typeof data.fraction === "number") setPartial(data);
        else {
          setPartial((current) =>
            current?.url === data.url ? undefined : current,
          );
          void receive(data);
        }
      };
      instance.onerror = () => {
        instance.terminate();
        worker.current = null;
        fallback();
      };
    } catch {
      fallback();
    }
    return () => {
      worker.current?.terminate();
      worker.current = null;
      wanted.current.clear();
      for (const entry of owned.current.values()) entry.release?.();
      owned.current.clear();
    };
  }, [paused]);
  useEffect(() => {
    if (paused) return;
    const list = JSON.parse(manifest) as Asset[];
    wanted.current = new Map(list.map((asset) => [asset.url, asset]));
    for (const [url, entry] of owned.current) {
      if (!wanted.current.has(url)) {
        entry.release?.();
        owned.current.delete(url);
      }
    }
    setReady(new Map(owned.current));
    if (worker.current)
      worker.current.postMessage(
        list.map((asset) => ({
          ...asset,
          cacheOnly,
          rangePlayback: !!navigator.serviceWorker?.controller,
          streamUncached,
        })),
      );
    else for (const { url } of list) useCachedAsset(url);
  }, [manifest, cacheOnly, paused, streamUncached]);
  return {
    stop() {
      worker.current?.terminate();
      worker.current = null;
    },
    assets: {
      cacheOnly,
      ready: cacheOnly
        ? new Map(
            [...ready].map(([url, asset]) => [
              url,
              assets.get(url)?.kind !== "media"
                ? asset
                : asset.localSource || asset.pdfData || asset.loadLocal
                  ? { ...asset, networkSource: undefined }
                  : { source: undefined },
            ]),
          )
        : ready,
    },
    centerReady: !centerFont || ready.has(centerFont),
    frameReady:
      (!frameFont || ready.has(frameFont)) &&
      currentMedia.every((media) => ready.has(mediaUrl(media))),
    done: [...assets.keys()].filter((url) => ready.has(url)).length,
    total: assets.size,
    partial:
      partial && assets.has(partial.url) && !ready.has(partial.url)
        ? partial.fraction
        : 0,
  };
}
