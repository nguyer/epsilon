import { useCurrentUser, useOfflineSession } from "./auth";
import { albumImage, coverUrl } from "./offline/album-art";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AlbumArt } from "@church/music-model";
import "./album-artwork.css";

export function AlbumArtwork({
  covers,
  sharedSource,
  fallback,
  size = "item",
}: {
  covers: AlbumArt[];
  // A paired controller uses the session's image lease, including its loading state.
  sharedSource?: string | null;
  fallback?: ReactNode;
  size?: "song" | "item" | "editor";
}) {
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const account = useCurrentUser()?.id;
  const offline = useOfflineSession();
  const target = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(
    size !== "song" || typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (
      size !== "song" ||
      !target.current ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: "400px" },
    );
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [size]);
  const [local, setLocal] = useState<{
    key: string;
    urls: Record<string, string>;
  }>();
  const versions = JSON.stringify(
    covers.map(({ arrangementId, version }) => ({ arrangementId, version })),
  );
  const source = JSON.stringify([account, versions, offline, visible]);
  useEffect(() => {
    if (!visible || sharedSource !== undefined) {
      setLocal(undefined);
      return;
    }
    let live = true;
    const urls: string[] = [];
    for (const cover of JSON.parse(versions) as AlbumArt[]) {
      const { version } = cover;
      const id = account + ":" + version;
      void (async () => {
        if (version.startsWith("upload:")) {
          const [, upload, size] = version.split(":");
          return (await import("./offline/transfers")).localBytes(
            upload,
            0,
            Number(size),
            "",
          );
        }
        if (account) return albumImage(account, cover, offline);
      })()
        .catch(() => undefined)
        .then((blob) => {
          if (!live) return;
          const url = blob
            ? URL.createObjectURL(blob)
            : !offline && !version.startsWith("upload:")
              ? coverUrl(cover)
              : undefined;
          if (!url) return;
          if (blob) urls.push(url);
          setLocal((old) => ({
            key: source,
            urls: { ...(old?.key === source ? old.urls : {}), [id]: url },
          }));
        });
    }
    return () => {
      live = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [account, offline, versions, visible, source, sharedSource]);
  const images = (
    sharedSource === undefined
      ? covers.map((c) =>
          local?.key === source
            ? local.urls[account + ":" + c.version]
            : undefined,
        )
      : [sharedSource]
  ).filter((src): src is string => !!src && !unavailable.includes(src));

  if (!images.length && fallback) return fallback;

  return (
    <span
      ref={target}
      className={"album-artwork album-artwork-" + size}
      aria-hidden="true"
    >
      {images.length ? (
        images.map((src) => (
          <img
            key={src}
            src={src}
            alt=""
            loading={size === "editor" ? undefined : "lazy"}
            decoding="async"
            draggable={false}
            onError={() => setUnavailable((current) => [...current, src])}
          />
        ))
      ) : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="2" />
          <path d="M8 12a4 4 0 0 1 4-4m4 4a4 4 0 0 1-4 4" />
        </svg>
      )}
    </span>
  );
}
