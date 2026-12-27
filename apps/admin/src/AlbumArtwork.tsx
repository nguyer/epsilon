import { useEffect, useState, type ReactNode } from "react";
import type { AlbumArt } from "@church/music-model";
import "./album-artwork.css";

export function AlbumArtwork({
  covers,
  fallback,
  size = "item",
}: {
  covers: AlbumArt[];
  fallback?: ReactNode;
  size?: "song" | "item" | "editor";
}) {
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [local, setLocal] = useState<Record<string, string>>({});
  const versions = covers
    .map((c) => c.version)
    .filter((v) => v.startsWith("upload:"))
    .join(",");
  useEffect(() => {
    if (!versions) return;
    let live = true;
    const urls: Record<string, string> = {};
    void Promise.all(
      versions.split(",").map(async (version) => {
        const [, id, size] = version.split(":");
        const data = await (
          await import("./offline/transfers")
        ).localBytes(id, 0, Number(size), "");
        if (live) urls[version] = URL.createObjectURL(data);
      }),
    )
      .then(() => {
        if (live) setLocal(urls);
      })
      .catch(() => {});
    return () => {
      live = false;
      Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [versions]);
  const images = covers
    .map(({ arrangementId, version }) =>
      version.startsWith("upload:")
        ? local[version]
        : "/api/arrangements/" + arrangementId + "/album-art/" + version,
    )
    .filter((src) => src && !unavailable.includes(src));

  if (!images.length && fallback) return fallback;

  return (
    <span className={"album-artwork album-artwork-" + size} aria-hidden="true">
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
