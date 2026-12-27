import { useEffect } from "react";
import { useOfflineSession } from "./auth";
import { cachedAsset, putAsset } from "./slides/assets";
import { useState } from "react";
import {
  mediaUrl,
  mediaThumbnailUrl,
  type MediaAssetReference,
} from "@church/slides-model";
import { SlidesIcon } from "./slides/SlidesIcon";
import "./media-thumbnail.css";
export function MediaThumbnail({
  preview,
  media,
  className = "",
}: {
  preview?: string | null;
  media: MediaAssetReference;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const offline = useOfflineSession();
  const url =
    media.kind === "video" ? mediaThumbnailUrl(media) : mediaUrl(media);
  const [local, setLocal] = useState<string>();
  useEffect(() => {
    if (!offline || preview || media.kind === "pdf" || media.kind === "audio")
      return;
    let active = true,
      source: string | undefined;
    setLocal(undefined);
    void cachedAsset(url)
      .then((blob) => {
        if (active && blob) {
          source = URL.createObjectURL(blob);
          setLocal(source);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      if (source) URL.revokeObjectURL(source);
    };
  }, [offline, url, preview, media.kind]);
  return (offline && !local && !preview) ||
    (!offline && preview === null) ||
    media.kind === "pdf" ||
    media.kind === "audio" ||
    failed === media.id ? (
    <span
      className={`media-thumbnail-fallback ${className}`}
      aria-hidden="true"
    >
      <SlidesIcon
        name={
          media.kind === "video"
            ? "video"
            : media.kind === "audio"
              ? "song"
              : "other"
        }
      />
    </span>
  ) : (
    <img
      className={className}
      src={preview ?? (offline ? local : url)}
      onLoad={() => {
        if (
          !offline &&
          !preview &&
          (media.kind === "video" || media.kind === "image")
        )
          void cachedAsset(url)
            .then(async (old) => {
              if (!old) {
                const r = await fetch(url, { cache: "force-cache" });
                if (r.ok) await putAsset(url, await r.blob());
              }
            })
            .catch(() => {});
      }}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setFailed(media.id)}
    />
  );
}
