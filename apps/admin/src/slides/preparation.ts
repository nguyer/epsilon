import { readResource, serverDownloads } from "./session-resource";
import { hasSoundtrack } from "./video-audio";
import { cachePeerAsset } from "./peer-assets";
import {
  ownPeerVideo,
  parkPeerVideo,
  peerVideoKey,
  reusePeerVideo,
} from "./peer-videos";
import { releaseVideoFile } from "../platform/video-files";
import { restoreAsset } from "./restart-files";
import { loadScreenAssets, screenAssets } from "./screen-assets";
import { coverUrl, albumImage, type serviceCovers } from "../offline/album-art";
import { useCurrentUser } from "../auth";
import { attachBudget } from "../offline/capacity";
import { attachStorage, nativeFiles } from "../platform/files";
import { createContext, useEffect, useRef, useState } from "react";
import {
  countdownTextStyle,
  mediaUrl,
  mediaThumbnailUrl,
  type CountdownPresentation,
  type SlideMedia,
  type SlideResources,
  type SlideStyle,
  type Watermark,
} from "@church/slides-model";

import { platform } from "../platform";
import { nativeMovie, cachedAsset, cachedAssetRecord } from "./assets";
import { thumbnailDataUrl } from "./media-cache";
import { assetLease } from "./asset-lease";

import {
  installSlideFont,
  readSlideFont,
  slideFont,
} from "./presentation-font";

type Frame = {
  blank?: boolean;
  style: SlideStyle;
  media?: SlideMedia;
  countdown?: CountdownPresentation;
  watermark?: Watermark;
};
function frameMedia(frame?: Frame) {
  if (!frame) return [];
  if (frame.blank) return frame.watermark ? [frame.watermark.image] : [];
  return [
    frame.media?.kind === "video" ? undefined : frame.style.backgroundMedia,
    frame.media,
    frame.watermark?.image,
  ].filter((value): value is SlideMedia => !!value);
}

type Asset = { url: string; kind: "font" | "media"; urgent: boolean };
export type ReadyAsset = {
  soundtrack?: boolean;
  nativeMovie?: import("./native-video").Movie;
  stored?: boolean;
  source?: string;
  localSource?: string;
  pdfData?: Blob;
  networkSource?: string;
  loadLocal?: () => Promise<string | undefined>;
  release?: () => void;
  retain?: () => () => void;
};
type AssetResult = {
  soundtrack?: boolean;
  url: string;
  blob?: Blob;
  stored?: boolean;
  checked?: boolean;
  damaged?: boolean;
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

// Popouts only need the current frame, including files supplied by a peer.
export function useScreenMedia(serviceId: string, frame?: Frame) {
  const screen = screenAssets(serviceId);
  return usePresentationMedia(
    [],
    frame,
    undefined,
    !navigator.onLine || !!screen,
    true,
    false,
    undefined,
    undefined,
    screen,
  );
}

export function usePresentationMedia(
  resources: SlideResources,
  frame?: Frame,
  centerStyle?: SlideStyle,
  cacheOnly = false,
  streamUncached = false,
  suspendDownloads = false,
  share?:
    | import("./local-share").LocalShare
    | import("./session-restart").RecoveredShare,
  covers?: ReturnType<typeof serviceCovers>,
  screen?: { service: string; key: string },
  verify = false,
  sources?: import("./peer-sources").PeerSources,
) {
  const [download] = useState(serverDownloads);
  const peerRef = useRef(sources);
  peerRef.current = sources;
  const account = useCurrentUser()?.id;
  const [attempt, retry] = useState(0);
  const visibleFrame = frame?.blank ? undefined : frame;
  const frameFont = visibleFrame && slideFont(visibleFrame.style);
  const frameTimerFont =
    visibleFrame?.countdown &&
    slideFont(countdownTextStyle(visibleFrame.style, visibleFrame.countdown));
  const centerFont = centerStyle && slideFont(centerStyle);
  const currentMedia = frameMedia(frame);
  const assets = new Map<string, Asset>();
  function add(url: string | undefined, kind: Asset["kind"], urgent = false) {
    if (url && !assets.has(url)) assets.set(url, { url, kind, urgent });
  }
  add(frameFont, "font", true);
  add(frameTimerFont, "font", true);
  add(centerFont, "font", true);
  for (const media of currentMedia) add(mediaUrl(media), "media", true);
  for (const media of currentMedia) {
    if (media.kind === "video") add(mediaThumbnailUrl(media), "media");
  }
  for (const item of resources) {
    add(slideFont(item.style), "font");
    for (const font of item.countdownFonts ?? []) add(slideFont(font), "font");
    for (const media of item.media) {
      add(mediaUrl(media), "media");
      if (media.kind === "video") add(mediaThumbnailUrl(media), "media");
    }
  }
  // Artwork shares the session transfer queue but never delays output readiness.
  const manifest = JSON.stringify([
    ...assets.values(),
    ...(share && covers
      ? covers.map((cover) => ({
          url: coverUrl(cover),
          kind: "media",
          urgent: false,
          cover,
        }))
      : []),
  ]);
  const [ready, setReady] = useState<ReadyAssets>(() => new Map());
  const [partial, setPartial] = useState<{ url: string; fraction: number }>();
  const [stalled, setStalled] = useState(false);
  const [checks, setChecks] = useState(new Map<string, boolean>());
  const worker = useRef<Worker | null>(null);
  const owned = useRef(new Map<string, ReadyAsset>());
  const generation = useRef(0);
  const [retryId, setRetryId] = useState(0);
  const loading = useRef(new Set<string>());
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
  async function receive({
    url,
    blob,
    stored,
    video,
    version,
    soundtrack,
    checked,
    damaged,
  }: AssetResult) {
    const epoch = generation.current;
    const asset = wanted.current.get(url);
    const ranged = !!stored && !!video && !blob;
    const downloaded = ranged || !!blob;
    if (!asset) return;
    if (checked) {
      setChecks((prev) => new Map(prev).set(url, !!stored));
      // Keep the current media lease while verifying. Replace it only if
      // the worker repaired the file or filled a previous cache miss.
      const old = owned.current.get(url);
      if (old && downloaded && (damaged || !old.stored)) {
        old.release?.();
        owned.current.delete(url);
      }
    }
    if (!canReceive(url, downloaded)) return;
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
      else if (share) stored = false;
    } else if (blob?.type.split(";")[0] === "application/pdf") {
      entry = { source: url, pdfData: blob };
    } else if (blob && asset.kind === "media") {
      const localSource = URL.createObjectURL(blob);
      entry = {
        nativeMovie:
          platform.video && stored
            ? await nativeMovie(url, blob, version).catch(() => undefined)
            : undefined,
        source: localSource,
        localSource,
        networkSource: url,
        release: () => URL.revokeObjectURL(localSource),
      };
    } else if (blob && asset.kind === "font") {
      const release = await installSlideFont(url, blob).catch(() => undefined);
      if (release) entry = { source: url, release };
      else if (share) stored = false;
    }
    if (ranged) entry.soundtrack = soundtrack;
    else if (blob?.type.startsWith("video/"))
      entry.soundtrack = await hasSoundtrack(blob).catch(() => false);
    if (
      epoch !== generation.current ||
      !wanted.current.has(url) ||
      !canReceive(url, downloaded)
    ) {
      entry.release?.();
      return;
    }
    entry.stored = !!stored;
    owned.current.set(
      url,
      entry.release ? { ...entry, ...assetLease(entry.release) } : entry,
    );
    setReady(new Map(owned.current));
  }
  function useCachedAsset(url: string) {
    const asset = wanted.current.get(url);
    const work =
      asset?.kind === "font"
        ? readSlideFont(url, cacheOnly || suspendDownloads)
        : cachedAsset(url);
    void work
      .catch(() => undefined)
      .then((blob) => receive({ url, blob, stored: !!blob }));
  }
  // A replacement channel for the same session keeps completed media leases.
  // The resources map belongs to the whole presentation, including host
  // handoffs. A changed admission ticket must not revoke playing blob URLs.
  const source = share?.resources ?? screen?.key;
  useEffect(() => {
    const reset = () => {
      generation.current++;
      loading.current.clear();
      worker.current?.terminate();
      worker.current = null;
      wanted.current.clear();
      for (const entry of owned.current.values()) entry.release?.();
      owned.current.clear();
    };
    if (source) return reset;
    function fallback() {
      for (const url of wanted.current.keys()) useCachedAsset(url);
    }
    try {
      const instance = new Worker(
        new URL("./asset-worker.js", import.meta.url),
        { type: "module" },
      );
      attachStorage(instance);
      if (account) attachBudget(instance, account);
      worker.current = instance;
      instance.onmessage = ({ data }) => {
        if (typeof data.lookup === "string") {
          const { lookup, url } = data;
          const request = wanted.current.has(url)
            ? peerRef.current?.lookup(url, data.internet === true)
            : undefined;
          void Promise.resolve(request)
            .then(Boolean, () => false)
            .then((found) => {
              if (worker.current === instance)
                instance.postMessage({ lookup, found });
            });
          return;
        }
        if (typeof data.fraction === "number") setPartial(data);
        else {
          setPartial((current) =>
            current?.url === data.url ? undefined : current,
          );
          void receive(data);
        }
      };
      instance.onerror = () => {
        if (worker.current !== instance) return;
        instance.terminate();
        worker.current = null;
        setChecks(new Map());
        setPartial(undefined);
        fallback();
      };
    } catch {
      fallback();
    }
    return reset;
  }, [attempt, account, source]);
  useEffect(() => {
    setChecks(new Map());
  }, [verify, attempt, source]);
  useEffect(() => {
    if (!share) return;
    generation.current++;
    loading.current.clear();
    for (const [url, entry] of owned.current)
      if (!entry.stored) {
        entry.release?.();
        owned.current.delete(url);
      }
  }, [share]);
  useEffect(() => {
    const list = JSON.parse(manifest) as (Asset & {
      cover?: ReturnType<typeof serviceCovers>[number];
    })[];
    wanted.current = new Map(list.map((asset) => [asset.url, asset]));
    if (verify)
      setChecks(
        (prev) => new Map([...prev].filter(([url]) => wanted.current.has(url))),
      );
    for (const [url, entry] of owned.current) {
      if (!wanted.current.has(url)) {
        entry.release?.();
        owned.current.delete(url);
      }
    }
    setReady(new Map(owned.current));
    if (screen) {
      const missing = list
        .filter((a) => !owned.current.get(a.url)?.stored)
        .map((a) => a.url);
      if (!missing.length) return;
      return loadScreenAssets(
        screen,
        missing,
        (url, blob) => void receive({ url, blob, stored: true }),
      );
    }
    if (share) {
      const epoch = generation.current;
      if ("recovered" in share) {
        for (const { url } of list) {
          if (owned.current.has(url) || loading.current.has(url)) continue;
          loading.current.add(url);
          void (async () => {
            const blob =
              share.resources.get(url) ??
              (account
                ? await restoreAsset(account, share.session, url).catch(
                    () => undefined,
                  )
                : undefined) ??
              (await cachedAsset(url).catch(() => undefined));
            if (epoch !== generation.current) return;
            if (blob) share.resources.set(url, blob);
            await receive({ url, blob, stored: !!blob });
            loading.current.delete(url);
          })();
        }
        return;
      }
      share.transfers.prioritize(list.map((a) => a.url));
      let lastUpdate = 0;
      share.transfers.progress = (url, fraction) => {
        if (epoch !== generation.current || Date.now() - lastUpdate < 120)
          return;
        lastUpdate = Date.now();
        setPartial({ url, fraction });
      };
      for (const url of share.resources.keys())
        if (!wanted.current.has(url)) {
          releaseVideoFile(share.resources.get(url)!);
          share.resources.delete(url);
        }
      // Durable entries are shared across services. Keep a short reconnect
      // lease only when the peer file cannot enter the normal asset cache.
      for (const { url, cover } of list) {
        if (owned.current.has(url) || loading.current.has(url)) continue;
        loading.current.add(url);
        void (async () => {
          try {
            const key =
              account && share.compareCache && share.hostDeviceKey
                ? peerVideoKey(account, share.hostDeviceKey, url)
                : undefined;
            const reused =
              key && !share.resources.has(url)
                ? await reusePeerVideo(key, (blob) =>
                    share.transfers.request(url, blob),
                  )
                : undefined;
            let blob =
              reused ??
              share.resources.get(url) ??
              (await (
                cover && account
                  ? albumImage(account, cover, true)
                  : cachedAsset(url, 60000)
              ).catch(() => undefined));
            if (
              epoch !== generation.current ||
              !wanted.current.has(url) ||
              share.closedSignal.aborted
            ) {
              if (reused) parkPeerVideo(reused);
              return;
            }
            if (
              !reused &&
              blob?.size &&
              share.compareCache &&
              !share.resources.has(url)
            ) {
              blob = await share.transfers.request(url, blob);
            }
            let fromServer = false;
            if (
              !blob?.size &&
              share.internet &&
              account &&
              !suspendDownloads &&
              navigator.onLine !== false
            ) {
              blob = await download(async () => {
                if (
                  epoch !== generation.current ||
                  !wanted.current.has(url) ||
                  share.closedSignal.aborted
                )
                  return;
                return cover
                  ? albumImage(account, cover, false, share.closedSignal)
                  : readResource(url, share.closedSignal, account, (fraction) =>
                      share.transfers.progress?.(url, fraction),
                    );
              });
              if (
                epoch !== generation.current ||
                !wanted.current.has(url) ||
                share.closedSignal.aborted
              ) {
                if (blob) releaseVideoFile(blob);
                return;
              }
              fromServer = !!blob?.size;
            }
            if (!blob?.size) {
              blob = await share.request(url);
              if (
                !blob?.size &&
                share.active &&
                epoch === generation.current &&
                wanted.current.has(url)
              ) {
                await new Promise((r) => setTimeout(r, 1000));
                if (epoch === generation.current && wanted.current.has(url))
                  blob = await share.request(url);
              }
            }
            if (blob?.size && !share.resources.has(url)) {
              const stored =
                !fromServer &&
                account &&
                share.verified &&
                !share.closedSignal.aborted &&
                epoch === generation.current &&
                (await cachePeerAsset(
                  account,
                  url,
                  blob,
                  share.collaboration.permissions,
                  cover,
                ).catch(() => false));
              if (!stored && key) ownPeerVideo(key, blob);
              if (
                epoch !== generation.current ||
                !wanted.current.has(url) ||
                share.closedSignal.aborted
              ) {
                parkPeerVideo(blob);
                return;
              }
              share.resources.set(url, blob);
            }
            if (epoch === generation.current)
              await receive({ url, blob, stored: !!blob });
          } finally {
            if (epoch === generation.current) {
              loading.current.delete(url);
              setPartial((current) =>
                current?.url === url ? undefined : current,
              );
            }
          }
        })();
      }
    } else if (worker.current)
      worker.current.postMessage(
        list.map((asset) => ({
          ...asset,
          peerFirst: !!sources,
          cacheOnly: cacheOnly || suspendDownloads,
          rangePlayback: !nativeFiles && !!navigator.serviceWorker?.controller,
          streamUncached,
          verify,
        })),
      );
    else for (const { url } of list) useCachedAsset(url);
  }, [
    manifest,
    sources,
    screen?.key,
    screen?.service,
    cacheOnly,
    streamUncached,
    verify,
    attempt,
    suspendDownloads,
    retryId,
    account,
    share,
  ]);
  useEffect(() => {
    if (!sources) return;
    function recheck() {
      const urls = [...wanted.current.keys()].filter(
        (url) => !owned.current.get(url)?.stored,
      );
      if (urls.length && sources?.available)
        worker.current?.postMessage({ recheck: urls });
    }
    recheck();
    return sources.subscribe(recheck);
  }, [sources]);
  function retryMissing() {
    for (const [url, entry] of owned.current) {
      if (entry.stored) continue;
      entry.release?.();
      owned.current.delete(url);
      share?.resources.delete(url);
    }
    setRetryId((n) => n + 1);
  }
  // A host can still be fetching a resource when a controller first asks for it.
  const missing = [...assets.keys()].some(
    (url) => ready.get(url)?.stored === false,
  );
  useEffect(() => {
    if (!missing || !share?.active) return;
    const timer = setTimeout(
      () => {
        if (share.active) retryMissing();
      },
      Math.min(30000, 3000 * 2 ** retryId),
    );
    return () => clearTimeout(timer);
  }, [share, missing, retryId]);
  const verifying = verify && !!worker.current;
  const unchecked = [...assets.keys()].filter((url) => !checks.has(url));
  const outstanding = verifying && unchecked.length > 0;
  useEffect(() => {
    setStalled(false);
    if (!outstanding) return;
    // Recover lost completion messages without evicting a playing media lease.
    const recheck = setTimeout(
      () => worker.current?.postMessage({ recheck: unchecked }),
      15000,
    );
    const timeout = setTimeout(() => setStalled(true), 75000);
    return () => {
      clearTimeout(recheck);
      clearTimeout(timeout);
    };
  }, [outstanding, manifest, attempt, checks, partial]);
  const verificationStalled = stalled && outstanding;

  return {
    verificationStalled,
    verificationPartial:
      verifying &&
      partial &&
      assets.has(partial.url) &&
      !checks.has(partial.url)
        ? partial.fraction
        : undefined,
    check: (url: string) =>
      verifying && wanted.current.has(url) ? checks.get(url) : true,
    checked: verifying
      ? [...assets.keys()].filter((url) => checks.has(url)).length
      : undefined,
    verified: verifying
      ? [...assets.keys()].filter(
          (url) => checks.get(url) && ready.get(url)?.stored,
        ).length
      : undefined,
    retryMissing,
    restart() {
      setPartial(undefined);
      retry((n) => n + 1);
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
      (!frameTimerFont || ready.has(frameTimerFont)) &&
      (!!frame?.blank ||
        currentMedia.every((media) => ready.has(mediaUrl(media)))),
    stored: [...assets.keys()].filter((url) => ready.get(url)?.stored).length,
    done: [...assets.keys()].filter((url) => ready.has(url)).length,
    total: assets.size,
    partial:
      partial && assets.has(partial.url) && !ready.has(partial.url)
        ? partial.fraction
        : 0,
  };
}
