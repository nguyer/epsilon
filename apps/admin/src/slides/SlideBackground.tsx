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
  useRef,
  useState,
} from "react";
import { PresentationAssets } from "./preparation";
import { mediaUrl, type MediaReference } from "@church/slides-model";
import { posters, acquireVideo, releaseVideo } from "./media-cache";
export function usePoster(media: MediaReference, enabled = true) {
  const [poster, setPoster] = useState<{ id: string; url: string } | null>(
    null,
  );
  useEffect(() => {
    if (media.kind !== "video" || !enabled) return;
    let active = true;
    void posters
      .get(media)
      .then((url) => {
        if (active) setPoster({ id: media.id, url });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [media.id, media.kind, enabled]);
  return poster?.id === media.id ? poster.url : undefined;
}
export function MediaLayer({
  media,
  background,
  playing,
  silent = false,
  onReady,
}: {
  media: MediaReference;
  background: boolean;
  playing: boolean;
  silent?: boolean;
  onReady?: () => void;
}) {
  const prepared = useContext(PresentationAssets);
  const original = mediaUrl(media);
  const preferred =
    prepared?.get(original)?.source ??
    (prepared === null ? original : undefined);
  const [failedSource, setFailedSource] = useState<string>();
  const [errorSource, setErrorSource] = useState<string>();
  const source = preferred && failedSource === preferred ? original : preferred;
  const error = !!source && errorSource === source;
  const video = useRef<HTMLVideoElement>(null),
    [blocked, setBlocked] = useState(false),
    poster = usePoster(media, !playing && !!source);
  const videoHost = useRef<HTMLSpanElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  useLayoutEffect(() => {
    if (media.kind !== "video" || !playing || !source || !videoHost.current)
      return;
    const node = acquireVideo(media, background, source);
    video.current = node;
    node.className = `slide-media ${background ? "" : "media-content"}`;
    node.muted = background || silent;
    node.loop = background;
    node.onloadeddata = () => ready.current?.();
    node.onplaying = () => ready.current?.();
    node.onerror = failed;
    videoHost.current.appendChild(node);
    if (node.error) failed();
    if (node.readyState >= 2) ready.current?.();
    return () => {
      node.onloadeddata = null;
      node.onplaying = null;
      node.onerror = null;
      node.remove();
      video.current = null;
      releaseVideo(media, node, background, source);
    };
  }, [media.id, media.kind, playing, background, silent, source]);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    let active = true;
    setBlocked(false);
    if (playing)
      void node.play().catch((reason: DOMException) => {
        if (!active) return;
        if (reason.name === "NotSupportedError") failed();
        else if (reason.name === "NotAllowedError") setBlocked(true);
      });
    else node.pause();
    return () => {
      active = false;
      node.pause();
    };
  }, [playing, media.id, background, silent, source]);
  const className = `slide-media ${background ? "" : "media-content"}`;
  function failed() {
    if (source !== original) {
      setFailedSource(source);
      return;
    }
    setErrorSource(source);
    ready.current?.();
  }
  return (
    <>
      {media.kind === "image" ? (
        source && (
          <img
            className={className}
            src={source}
            alt=""
            onLoad={() => ready.current?.()}
            onError={failed}
          />
        )
      ) : !playing ? (
        <>
          {poster && (
            <img
              className={className}
              src={poster}
              alt=""
              onLoad={() => ready.current?.()}
            />
          )}
        </>
      ) : (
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
  media,
  color,
  playing,
}: {
  media?: MediaReference;
  color: string;
  playing: boolean;
}) {
  const key = media
    ? `media:${media.id}:${media.kind === "image" ? color : ""}`
    : `color:${color}`;
  const target = useRef(key);
  target.current = key;
  const [layers, setLayers] = useState<BackgroundLayer[]>([
    { key, color, media, visible: true },
  ]);
  useLayoutEffect(() => {
    setLayers((current) =>
      requestBackground(
        current,
        { key, color, media, visible: !playing || !media },
        playing,
      ),
    );
  }, [key, color, playing]);
  const incoming = layers.at(-1);
  useEffect(() => {
    if (layers.length < 2 || !incoming?.visible) return;
    const timeout = setTimeout(
      () => setLayers((current) => finishBackground(current, incoming.key)),
      350,
    );
    return () => clearTimeout(timeout);
  }, [incoming?.key, incoming?.visible, layers.length]);
  return (
    <div className="slide-backgrounds" aria-hidden="true">
      {layers.map((layer) => (
        <div
          key={layer.key}
          className={`slide-background-layer ${layers.length > 1 && layer.key === incoming?.key && layer.visible ? "background-reveal" : ""}`}
          style={{
            background: layer.media?.kind === "video" ? "#000" : layer.color,
            opacity: layer.visible ? 1 : 0,
          }}
        >
          {layer.media && (
            <MediaLayer
              media={layer.media}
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
      ))}
    </div>
  );
}
