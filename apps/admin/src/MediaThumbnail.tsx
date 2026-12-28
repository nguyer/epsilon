import { useEffect, useState } from "react";
import { useOfflineSession } from "./auth";
import { mediaPreview } from "./offline/media-previews";
import { cachedAsset } from "./slides/assets";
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
  media: MediaAssetReference & { mime?: string };
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const sessionOffline = useOfflineSession();
  const offline = sessionOffline || preview === null;
  const { id, kind, mime } = media;
  const [local, setLocal] = useState<{ id: string; url: string }>();
  useEffect(() => {
    if (preview || kind === "pdf" || kind === "audio") return;
    let active = true,
      source: string | undefined;
    const asset = { id, kind, mime };
    void (async () => {
      const blob = await mediaPreview(asset, offline);
      if (!active) return;
      if (blob) {
        source = URL.createObjectURL(blob);
        setLocal({ id, url: source });
      } else if (!offline) {
        setLocal({
          id,
          url: kind === "image" ? mediaUrl(asset) : mediaThumbnailUrl(asset),
        });
      } else if (kind === "video") {
        const video = await cachedAsset(mediaUrl(asset), 60000);
        if (!active || !video) return;
        source = URL.createObjectURL(video);
        const { videoStills } = await import("./slides/media-cache");
        if (!active) return;
        const url = await videoStills.get({ kind: "video", id, source });
        if (active) setLocal({ id, url });
      }
    })().catch(() => {});
    return () => {
      active = false;
      if (source) URL.revokeObjectURL(source);
    };
  }, [offline, preview, id, kind, mime]);
  const src = preview ?? (local?.id === id ? local.url : undefined);
  return !src || failed === src ? (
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
      src={src}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setFailed(src)}
    />
  );
}
