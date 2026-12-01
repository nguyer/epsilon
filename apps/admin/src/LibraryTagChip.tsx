import type { CSSProperties } from "react";
import type { LibraryTag } from "@church/music-model";
import "./library-tags.css";

export function LibraryTagChip({
  tag,
  action,
  label,
  disabled,
}: {
  tag: LibraryTag;
  action?: () => void;
  label?: string;
  disabled?: boolean;
}) {
  const style = tag.color
    ? ({ "--library-tag-color": tag.color } as CSSProperties)
    : undefined;
  return action ? (
    <button
      type="button"
      className="library-tag-chip"
      style={style}
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={action}
    >
      {tag.name}
    </button>
  ) : (
    <span className="library-tag-chip" style={style}>
      {tag.name}
    </span>
  );
}
