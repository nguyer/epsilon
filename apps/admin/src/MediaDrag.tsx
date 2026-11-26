import { useDraggable, useDroppable } from "@dnd-kit/core";
import { useState, type ReactNode, type DragEvent } from "react";
import type { MediaItem } from "./media-selection";
import { mediaKey } from "./media-selection";
export function MediaDrop({
  id,
  target,
  disabled,
  children,
  className = "",
  external,
  internal = true,
}: {
  id: string;
  target?: string;
  disabled: boolean;
  children: ReactNode;
  className?: string;
  external?: (event: DragEvent) => void;
  internal?: boolean;
}) {
  const [externalOver, setExternalOver] = useState(false);
  const { setNodeRef, isOver } = useDroppable({
    id,
    disabled: disabled || !internal,
    data: { target: target ?? id },
  });
  return (
    <div
      ref={setNodeRef}
      className={`${className} ${(isOver || externalOver) && !disabled ? "media-drop-over" : ""}`}
      onDragOver={(e) => {
        if (external && !disabled && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "copy";
          setExternalOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          setExternalOver(false);
      }}
      onDrop={(e) => {
        setExternalOver(false);
        if (external && !disabled && e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
          external(e);
        }
      }}
    >
      {children}
    </div>
  );
}
export function MediaDragRow({
  item,
  disabled,
  selected,
  children,
  doubleClick,
}: {
  item: MediaItem;
  disabled: boolean;
  selected: boolean;
  children: ReactNode;
  doubleClick?: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: mediaKey(item),
    data: item,
    disabled,
  });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      role="group"
      aria-label={item.name}
      className={`media-file-row ${selected ? "media-selected" : ""} ${isDragging ? "media-dragging" : ""}`}
      onDoubleClick={doubleClick}
    >
      {children}
    </div>
  );
}
export const stopMediaControlDrag = {
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onTouchStart: (e: React.TouchEvent) => e.stopPropagation(),
};
