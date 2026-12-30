import { wireVideo } from "./video-control";
import { videoStarts, maxWait } from "./video-start";
import { playNative } from "./native-video";
import { platform } from "../platform";
import {
  startOnCue,
  elapsedTransition,
  backgroundCorrection,
  latePosition,
} from "./presentation-clock";
import { t as tr } from "../i18n";
import {
  requestBackground,
  revealBackground,
  finishBackground,
  type BackgroundLayer,
} from "./background-state";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { PresentationAssets, type ReadyAsset } from "./preparation";
import {
  mediaUrl,
  mediaThumbnailUrl,
  type MediaReference,
} from "@church/slides-model";
import {
  cachedPosters,
  posters,
  videoStills,
  acquireVideo,
  releaseVideo,
} from "./media-cache";
export function usePresentationAsset(url: string, keep: boolean) {
  const prepared = useContext(PresentationAssets);
  const retained = useRef<{ url: string; asset: ReadyAsset } | undefined>(
    undefined,
  );
  const preparedAsset = prepared?.ready.get(url);
  const asset = preparedAsset?.source
    ? preparedAsset
    : keep && retained.current?.url === url
      ? retained.current.asset
      : preparedAsset;

  useLayoutEffect(() => {
    if (!keep || !asset) {
      retained.current = undefined;
      return;
    }
    retained.current = { url, asset };
    return asset.retain?.();
  }, [keep, url, asset?.source, asset?.retain]);

  return asset;
}

function usePoster(
  media: MediaReference,
  enabled: boolean,
  failed: readonly string[],
  keep: boolean,
  videoAsset: ReadyAsset | undefined,
) {
  const cacheOnly = useContext(PresentationAssets)?.cacheOnly ?? false;
  const thumbnail = usePresentationAsset(mediaThumbnailUrl(media), keep);
  const cached =
    thumbnail?.localSource && !failed.includes(thumbnail.localSource)
      ? thumbnail.localSource
      : undefined;
  const localVideo =
    videoAsset?.localSource ??
    (videoAsset?.loadLocal ? videoAsset.source : undefined);
  const loadLocal = videoAsset?.loadLocal;
  const [poster, setPoster] = useState<{ id: string; url: string } | null>(
    null,
  );
  useEffect(() => {
    if (media.kind !== "video" || !enabled || cached) return;
    let active = true;
    async function load() {
      let url = await cachedPosters.get(media).catch(() => undefined);
      if (!active) return;
      if ((!url || failed.includes(url)) && !cacheOnly && navigator.onLine) {
        url = await posters.get(media).catch(() => undefined);
        if (!active) return;
      }
      if ((!url || failed.includes(url)) && localVideo) {
        url = await videoStills
          .get({ ...media, source: localVideo })
          .catch(async () => {
            if (!active) return;
            const fallback = await loadLocal?.();
            if (fallback && active)
              return videoStills.get({ ...media, source: fallback });
          })
          .catch(() => undefined);
      }
      if (active && url && !failed.includes(url))
        setPoster({ id: media.id, url });
    }
    void load();
    return () => {
      active = false;
    };
  }, [
    media.id,
    media.kind,
    enabled,
    cached,
    localVideo,
    loadLocal,
    cacheOnly,
    failed,
  ]);
  const generated =
    poster?.id === media.id && (!cacheOnly || poster.url.startsWith("data:"))
      ? poster.url
      : undefined;
  return (
    cached ?? (generated && !failed.includes(generated) ? generated : undefined)
  );
}
const noFailedPosters: readonly string[] = [];

export function MediaLayer({
  media,
  background,
  playing,
  silent = false,
  startedAt,
  videoCue,
  sharedVideo,
  onReady,
  onEnded,
  onAspectRatio,
}: {
  media: MediaReference;
  background: boolean;
  playing: boolean;
  silent?: boolean;
  startedAt?: number;
  videoCue?: number;
  sharedVideo?: boolean;
  onReady?: () => void;
  onEnded?: () => void;
  onAspectRatio?: (ratio: number) => void;
}) {
  const prepared = useContext(PresentationAssets);
  const original = mediaUrl(media);
  const keepBackground = playing;
  const asset = usePresentationAsset(original, keepBackground);
  const [failures, setFailures] = useState<{
    asset: string;
    sources: string[];
  }>();
  const playbackKey = asset?.source ?? original;
  const failedSources = failures?.asset === playbackKey ? failures.sources : [];
  const [localFallback, setLocalFallback] = useState<{
    key: string;
    source?: string;
  }>();
  const loadLocal = asset?.loadLocal;
  const tryLocal =
    !!loadLocal && !!asset?.source && failedSources.includes(asset.source);
  const fallback =
    localFallback?.key === playbackKey ? localFallback : undefined;
  const fallbackPending = tryLocal && !fallback;
  useEffect(() => {
    if (!tryLocal || !loadLocal) return;
    let active = true;
    void loadLocal().then((source) => {
      if (active) setLocalFallback({ key: playbackKey, source });
    });
    return () => {
      active = false;
    };
  }, [tryLocal, loadLocal, playbackKey]);
  const sources =
    prepared === null
      ? [original]
      : [
          asset?.source,
          asset?.localSource,
          fallback?.source,
          fallbackPending ? undefined : asset?.networkSource,
        ];
  const source = sources.find((url) => url && !failedSources.includes(url));
  const error = !source && !fallbackPending && failedSources.length > 0;
  const [failedPoster, setFailedPoster] = useState<{
    id: string;
    urls: string[];
  }>();
  const [videoFrame, setVideoFrame] = useState<string>();
  const video = useRef<HTMLVideoElement>(null);
  const native = useRef<ReturnType<typeof playNative> | null>(null);
  const [failedMovie, setFailedMovie] = useState<string>();
  const muted = useRef(false);
  muted.current = background || silent;
  const [blocked, setBlocked] = useState(false);
  const showStill =
    media.kind === "video" &&
    (!playing || (background && (!source || videoFrame !== source)));
  const poster = usePoster(
    media,
    showStill,
    failedPoster?.id === media.id ? failedPoster.urls : noFailedPosters,
    keepBackground,
    asset,
  );
  const [loadedPoster, setLoadedPoster] = useState<string>();
  const resolved = !!asset;
  const videoHost = useRef<HTMLSpanElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const start = useRef(startedAt);
  start.current = startedAt;
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const aspect = useRef(onAspectRatio);
  aspect.current = onAspectRatio;
  useLayoutEffect(() => {
    if (media.kind !== "video" || !playing || !source || !videoHost.current)
      return;
    let active = true;
    const target = start.current;
    const coordinated =
      !!sharedVideo &&
      videoCue !== undefined &&
      target !== undefined &&
      target + maxWait > Date.now() &&
      target <= Date.now() + 1000;

    const movie = asset?.nativeMovie;
    if (
      platform.video &&
      movie &&
      failedMovie !== playbackKey &&
      !background &&
      videoHost.current.closest(".audience-screen") &&
      (target === undefined || target > Date.now() - 850)
    ) {
      const player = playNative(
        platform.video,
        videoHost.current,
        movie,
        coordinated ? { id: videoCue, target } : undefined,
        () => muted.current,
        () => ready.current?.(),
        () => ended.current?.(),
        () => setFailedMovie(playbackKey),
        videoCue,
      );
      native.current = player;
      return () => {
        native.current = null;
        player.dispose();
      };
    }
    const node = acquireVideo(media, background, source);
    video.current = node;
    node.className = `slide-media ${background ? "" : "media-content"}`;
    node.muted = muted.current;
    node.loop = background;
    // Preloading can paint the first frame and fire loadeddata long before play().
    // Keep it hidden and hold the outgoing slide until the shared cue.
    let released = background;
    node.style.opacity = !released || node.readyState < 2 ? "0" : "";
    const frameReady = () => {
      if (!released) return;
      node.style.opacity = "";
      setVideoFrame(source);
      ready.current?.();
    };
    const controls =
      !background && videoCue !== undefined
        ? wireVideo(node, videoCue, () => setBlocked(true))
        : undefined;
    const dimensionsReady = () => {
      if (
        !coordinated &&
        target !== undefined &&
        Number.isFinite(node.duration)
      ) {
        const elapsed = (Date.now() - target) / 1000;
        const position = background
          ? backgroundCorrection(elapsed, node.duration, node.currentTime)?.seek
          : latePosition(elapsed, node.duration);
        if (position !== undefined) node.currentTime = position;
      }
      if (released) controls?.restore();
      if (node.videoWidth && node.videoHeight)
        aspect.current?.(node.videoWidth / node.videoHeight);
    };
    node.onloadedmetadata = dimensionsReady;
    dimensionsReady();
    node.onloadeddata = frameReady;
    node.onplaying = frameReady;
    node.onerror = failed;
    node.onended = () => {
      if (released && node.ended) ended.current?.();
    };
    videoHost.current.appendChild(node);
    if (node.error) failed();
    if (node.readyState >= 2) frameReady();
    setBlocked(false);
    if (coordinated) {
      const decoded = () => {
        node.oncanplay = null;
        videoStarts.decodedFrame(videoCue);
      };
      if (node.readyState >= 3) decoded();
      else node.oncanplay = decoded;
    }

    const begin = () => {
      released = true;
      if (!background && node.readyState >= 2) frameReady();
      if (controls?.restore()) return;
      void node.play().catch((reason: DOMException) => {
        if (!active) return;
        if (reason.name === "NotSupportedError" || node.error) failed();
        else if (reason.name === "NotAllowedError") setBlocked(true);
      });
    };
    const cancelStart = coordinated
      ? videoStarts.when(videoCue, target, begin)
      : startOnCue(() => (background ? undefined : start.current), begin);
    const retryLocal =
      loadLocal && source === asset?.source
        ? window.setTimeout(() => {
            if (node.readyState < 2 && !node.error) failed();
          }, 5000)
        : undefined;
    return () => {
      active = false;
      controls?.close();
      cancelStart();
      window.clearTimeout(retryLocal);
      node.oncanplay = null;
      node.onloadedmetadata = null;
      node.onloadeddata = null;
      node.onplaying = null;
      node.onwaiting = null;
      node.onerror = null;
      node.onended = null;
      node.remove();
      video.current = null;
      releaseVideo(media, node, background, source);
    };
  }, [
    media.id,
    media.kind,
    playing,
    background,
    source,
    asset?.source,
    loadLocal,
    playbackKey,
    failedMovie,
  ]);
  useLayoutEffect(() => {
    native.current?.mute();
    if (video.current) video.current.muted = background || silent;
  }, [background, silent]);
  const className = `slide-media ${background ? "" : "media-content"}`;
  function failed() {
    if (!source) return;
    setVideoFrame(undefined);
    setFailures((previous) => {
      const list = previous?.asset === playbackKey ? previous.sources : [];
      return list.includes(source)
        ? previous
        : { asset: playbackKey, sources: [...list, source] };
    });
  }
  useEffect(() => {
    if (!playing || (poster && loadedPoster !== poster)) return;
    if (
      (!source && !fallbackPending && (error || resolved)) ||
      (blocked && poster)
    )
      ready.current?.();
  }, [
    playing,
    source,
    fallbackPending,
    error,
    resolved,
    blocked,
    poster,
    loadedPoster,
  ]);
  return (
    <>
      {media.kind === "image" && source && (
        <img
          className={className}
          src={source}
          alt=""
          onLoad={({ currentTarget: image }) => {
            if (image.naturalWidth && image.naturalHeight)
              aspect.current?.(image.naturalWidth / image.naturalHeight);
            ready.current?.();
          }}
          onError={failed}
        />
      )}
      {showStill && poster && (
        <img
          className={className}
          src={poster}
          alt=""
          onLoad={() => {
            setLoadedPoster(poster);
            if (!playing) ready.current?.();
          }}
          onError={() =>
            setFailedPoster((previous) => ({
              id: media.id,
              urls: [
                ...(previous?.id === media.id ? previous.urls : []),
                poster,
              ],
            }))
          }
        />
      )}
      {media.kind === "video" && playing && (
        <span ref={videoHost} style={{ display: "contents" }} />
      )}
      {error && (
        <span className="media-error" role="status">
          {tr("Media could not be played. Check this file's browser format.")}
        </span>
      )}
      {blocked && playing && !error && (
        <button
          className="media-play"
          onClick={() =>
            void video.current
              ?.play()
              .then(() => setBlocked(false))
              .catch(() => setBlocked(true))
          }
        >
          {tr("Play video")}
        </button>
      )}
    </>
  );
}
export function SlideBackground({
  timing,
  media,
  color,
  playing,
  fadeMs,
  sequential,
  blackout,
}: {
  timing?: import("@church/slides-model").OutputState["timing"];
  media?: MediaReference;
  color: string;
  playing: boolean;
  fadeMs: number;
  sequential: boolean;
  blackout: boolean;
}) {
  const key = blackout
    ? "blackout"
    : media
      ? `media:${media.id}:${media.kind === "image" ? color : ""}`
      : `color:${color}`;
  const target = useRef(key);
  target.current = key;
  const [layers, setLayers] = useState<BackgroundLayer[]>([
    { key, color, media, blackout, visible: true },
  ]);
  useLayoutEffect(() => {
    setLayers((current) =>
      requestBackground(
        current,
        {
          key,
          color,
          media,
          fadeMs,
          sequential,
          blackout,
          visible: !playing || !media,
        },
        playing,
      ),
    );
  }, [key, color, playing, fadeMs, sequential, blackout]);
  const incoming = layers.at(-1);
  const elapsed = useMemo(
    () => elapsedTransition(timing?.at),
    [incoming?.key, incoming?.visible],
  );
  useEffect(() => {
    if (layers.length < 2 || !incoming?.visible) return;
    const duration = window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches
      ? 0
      : (incoming.fadeMs ?? 0);
    const timeout = setTimeout(
      () => setLayers((current) => finishBackground(current, incoming.key)),
      duration ? Math.max(0, duration - elapsed) + 50 : 0,
    );
    return () => clearTimeout(timeout);
  }, [incoming?.key, incoming?.visible, incoming?.fadeMs, layers.length]);
  const fading = layers.length > 1 && incoming?.visible && !!incoming.fadeMs;
  const duration = incoming?.fadeMs ?? 0;
  const fadeThrough =
    incoming?.sequential && layers.every((layer) => !layer.blackout);
  const delay = fadeThrough ? duration / 2 : 0;
  return (
    <div className="slide-backgrounds" aria-hidden={!playing}>
      {layers.map((layer) => {
        const entering = layer.key === incoming?.key;
        const animation = fading
          ? entering
            ? "background-reveal"
            : fadeThrough
              ? "background-exit"
              : ""
          : "";
        return (
          <div
            key={layer.key}
            className={`slide-background-layer ${animation}`}
            style={{
              background: layer.media?.kind === "video" ? "#000" : layer.color,
              opacity: layer.visible ? 1 : 0,
              animationDuration: `${duration - delay}ms`,
              animationDelay: fading
                ? String((entering ? delay : 0) - elapsed) + "ms"
                : undefined,
            }}
          >
            {layer.media && (
              <MediaLayer
                media={layer.media}
                startedAt={timing?.backgrounds[layer.media.id]}
                background
                playing={playing}
                silent
                onReady={() => {
                  setLayers((current) =>
                    revealBackground(current, layer.key, target.current),
                  );
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
