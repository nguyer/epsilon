import { useState } from "react";
import {
  mediaUrl,
  mediaThumbnailUrl,
  type MediaAssetReference,
} from "@church/slides-model";
import { SlidesIcon } from "./slides/SlidesIcon";
import "./media-thumbnail.css";
export function MediaThumbnail({
  media,
  className = "",
}: {
  media: MediaAssetReference;
  className?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return media.kind === "pdf" || failed === media.id ? (
    <span
      className={`media-thumbnail-fallback ${className}`}
      aria-hidden="true"
    >
      <SlidesIcon name={media.kind === "video" ? "video" : "other"} />
    </span>
  ) : (
    <img
      className={className}
      src={media.kind === "video" ? mediaThumbnailUrl(media) : mediaUrl(media)}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setFailed(media.id)}
    />
  );
}
