import { marqueeSelection } from "../media-selection";
import { useEffect, useRef, type PointerEvent } from "react";

export function useSlideMarquee(
  selected: string[],
  select: (ids: string[]) => void,
  clearGroup: () => void,
  mode: "slides" | "media" = "slides",
) {
  const dragged = useRef(false);
  const overlay = useRef<HTMLDivElement>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  function start(event: PointerEvent<HTMLDivElement>) {
    const file =
      mode === "media" && event.target instanceof Element
        ? event.target.closest<HTMLElement>("button[data-media-id]:enabled")
        : null;
    const list = event.currentTarget,
      box = overlay.current;
    if (
      !box ||
      cancel.current ||
      event.button !== 0 ||
      !event.isPrimary ||
      event.pointerType === "touch" ||
      !(event.target instanceof Element) ||
      !list.contains(event.target) ||
      (!file &&
        event.target.closest(
          ".editor-slide-card, .slide-add-menu, button, [popover]",
        ))
    )
      return;
    dragged.current = false;
    const style = box.style;
    const bounds = list.getBoundingClientRect();
    if (event.clientX - bounds.left >= list.clientWidth) return;
    event.preventDefault();
    list.focus({ preventScroll: true });
    const pointer = event.pointerId;
    // Keep clicks on the original file button until a drag is recognized.
    (file ?? list).setPointerCapture(pointer);
    const originX = event.clientX,
      originY = event.clientY;
    const startY = originY + list.scrollTop;
    const retained = new Set(
      event.ctrlKey || event.metaKey || event.shiftKey ? selected : [],
    );
    const cards = Array.from(
      list.querySelectorAll<HTMLElement>(
        mode === "media" ? "button[data-media-id]:enabled" : "[data-slide-id]",
      ),
      (card) => {
        const rect = card.getBoundingClientRect();
        return {
          id: mode === "media" ? card.dataset.mediaId! : card.dataset.slideId!,
          left: rect.left,
          right: rect.right,
          top: rect.top + list.scrollTop,
          bottom: rect.bottom + list.scrollTop,
        };
      },
    );
    let x = originX,
      y = originY,
      raf = 0,
      last = mode === "media" ? selected.join(",") : "";
    function draw() {
      cancelAnimationFrame(raf);
      const speed = Math.max(
        -16,
        Math.min(
          16,
          Math.min(0, y - bounds.top - 32) +
            Math.max(0, y - bounds.bottom + 32),
        ),
      );
      const before = list.scrollTop;
      list.scrollTop += speed;
      if (list.scrollTop !== before) raf = requestAnimationFrame(draw);
      const endY = Math.min(
        bounds.top + list.scrollHeight,
        Math.max(bounds.top, y + list.scrollTop),
      );
      const left = Math.min(originX, x),
        right = Math.max(originX, x),
        top = Math.min(startY, endY),
        bottom = Math.max(startY, endY);
      Object.assign(style, {
        display: "block",
        left: left - bounds.left + "px",
        top: top - bounds.top + "px",
        width: right - left + "px",
        height: bottom - top + "px",
      });
      const ids = marqueeSelection(
        cards,
        { left, right, top, bottom },
        retained,
        mode,
      );
      const key = ids.join(",");
      if (key !== last) {
        last = key;
        select(ids.length || mode === "media" ? ids : selected);
      }
    }
    function move(e: globalThis.PointerEvent) {
      if (e.pointerId !== pointer) return;
      x = Math.max(
        bounds.left,
        Math.min(bounds.left + list.clientWidth, e.clientX),
      );
      y = e.clientY;
      if (!style.display && Math.hypot(x - originX, y - originY) < 4) return;
      dragged.current = true;
      draw();
    }
    function release(e: globalThis.PointerEvent) {
      if (
        e.pointerId === pointer &&
        mode === "slides" &&
        !style.display &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey
      )
        clearGroup();
    }
    function cleanup() {
      list.removeEventListener("pointerup", release);
      cancelAnimationFrame(raf);
      style.display = "";
      list.removeEventListener("pointermove", move);
      list.removeEventListener("lostpointercapture", end);
      cancel.current = null;
    }
    function end(e: globalThis.PointerEvent) {
      if (e.pointerId === pointer) cleanup();
    }
    cancel.current = cleanup;
    list.addEventListener("pointerup", release);
    list.addEventListener("pointermove", move);
    list.addEventListener("lostpointercapture", end);
  }
  return { overlay, start, active: cancel, dragged };
}
