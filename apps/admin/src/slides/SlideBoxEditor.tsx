import { useRef, type PointerEvent } from "react";
import { slideHeight, slideWidth, type SlideBox } from "@church/slides-model";
import { t as tr } from "../i18n";
import { adjustSlideBox, boxPosition, type BoxHandle } from "./slide-box";

const handles = [
  ["move", "Move box"],
  ["top-left", "Resize from top left"],
  ["top-right", "Resize from top right"],
  ["bottom-left", "Resize from bottom left"],
  ["bottom-right", "Resize from bottom right"],
] as const;

type Draft = ReturnType<typeof adjustSlideBox>;

export function SlideBoxEditor({
  bounds,
  ratio,
  draft,
  preview,
  commit,
}: {
  bounds: SlideBox;
  ratio?: number;
  draft: Draft | null;
  preview: (draft: Draft | null) => void;
  commit: (value: SlideBox) => void;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: number;
    handle: BoxHandle;
    x: number;
    y: number;
    box: SlideBox;
    sizing: DOMRect;
    changed: boolean;
  } | null>(null);
  function start(event: PointerEvent<HTMLElement>, handle: BoxHandle) {
    if (event.button !== 0 || !event.isPrimary || !overlay.current) return;
    event.stopPropagation();
    if (event.currentTarget instanceof HTMLButtonElement)
      event.currentTarget.focus({ preventScroll: true });
    else event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId,
      handle,
      x: event.clientX,
      y: event.clientY,
      box: bounds,
      sizing: overlay.current.getBoundingClientRect(),
      changed: false,
    };
  }
  function update(event: PointerEvent<HTMLElement>, finish = false) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    event.stopPropagation();
    const dx = event.clientX - gesture.x,
      dy = event.clientY - gesture.y;
    const { sizing, box } = gesture;
    if (Math.hypot(dx, dy) >= 2) gesture.changed = true;
    if (gesture.changed && sizing.width && sizing.height) {
      const next = adjustSlideBox(
        box,
        gesture.handle,
        (dx * slideWidth) / sizing.width,
        (dy * slideHeight) / sizing.height,
        {
          ratio: ratio ?? (event.shiftKey ? box.width / box.height : undefined),
          centered: event.ctrlKey,
          tolerance: (6 * slideWidth) / sizing.width,
        },
      );
      if (finish) commit(next.bounds);
      else preview(next);
    }
    if (finish) cancel();
  }
  function cancel() {
    drag.current = null;
    preview(null);
  }
  const gestureHandlers = {
    onPointerMove: (event: PointerEvent<HTMLElement>) => update(event),
    onPointerUp: (event: PointerEvent<HTMLElement>) => update(event, true),
    onLostPointerCapture: () => {
      if (drag.current) cancel();
    },
  };
  const position = boxPosition(draft?.bounds ?? bounds);
  return (
    <div className="slide-box-editor" ref={overlay}>
      <div
        className="slide-box-drag-area"
        aria-hidden="true"
        style={position}
        onPointerDown={(event) => start(event, "move")}
        {...gestureHandlers}
      />
      {draft?.guides.x !== undefined && (
        <div
          className="slide-box-guide vertical"
          style={{ left: `${(100 * draft.guides.x) / slideWidth}%` }}
        />
      )}
      {draft?.guides.y !== undefined && (
        <div
          className="slide-box-guide horizontal"
          style={{ top: `${(100 * draft.guides.y) / slideHeight}%` }}
        />
      )}
      <div className="slide-box-outline" style={position}>
        {handles.map(([handle, label]) => (
          <button
            key={handle}
            type="button"
            className={`slide-box-handle ${handle}`}
            title={tr(label)}
            aria-label={tr(label)}
            onPointerDown={(event) => start(event, handle)}
            {...gestureHandlers}
            onKeyDown={(event) => {
              const delta = {
                ArrowLeft: [-1, 0],
                ArrowRight: [1, 0],
                ArrowUp: [0, -1],
                ArrowDown: [0, 1],
              }[event.key];
              if (!delta) return;
              event.preventDefault();
              event.stopPropagation();
              const { bounds: next } = adjustSlideBox(
                bounds,
                handle,
                delta[0] * 8,
                delta[1] * 8,
                {
                  ratio:
                    ratio ??
                    (event.shiftKey ? bounds.width / bounds.height : undefined),
                  centered: event.ctrlKey,
                  tolerance: 0,
                },
              );
              commit(next);
            }}
          />
        ))}
      </div>
    </div>
  );
}
