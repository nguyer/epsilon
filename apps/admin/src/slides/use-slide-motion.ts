import { useLayoutEffect, useRef, type RefObject } from "react";
import type { Modifier } from "@dnd-kit/core";

const selector = ".editor-slide-card[data-slide-id]";
const motion = { duration: 220, easing: "ease-out" };
type Origin = { rect: DOMRect; card: HTMLElement };

export function useSlideMotion(list: RefObject<HTMLDivElement | null>) {
  const pending = useRef<Map<string, Origin> | null>(null);

  // Keep the drag (including the offset cards behind it) inside the scrollport.
  const restrictToList: Modifier = ({
    transform,
    activeNodeRect: rect,
    active,
  }) => {
    const container = list.current;
    if (!container || !rect) return transform;
    const bounds = container.getBoundingClientRect();
    const left = bounds.left + container.clientLeft;
    const top = bounds.top + container.clientTop;
    const inset = active?.data.current?.groupSize > 1 ? 12 : 0;
    return {
      ...transform,
      x: Math.max(
        left - rect.left,
        Math.min(
          left + container.clientWidth - rect.right - inset,
          transform.x,
        ),
      ),
      y: Math.max(
        top - rect.top,
        Math.min(
          top + container.clientHeight - rect.bottom - inset,
          transform.y,
        ),
      ),
    };
  };

  function capture() {
    if (
      !list.current ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const origins = new Map<string, Origin>();
    for (const card of list.current.querySelectorAll<HTMLElement>(selector)) {
      origins.set(card.dataset.slideId!, {
        rect: card.getBoundingClientRect(),
        card,
      });
    }
    pending.current = origins;
  }

  // IDs survive reparenting across a loop boundary. Measure all destinations
  // before starting animations so each edit has a single layout pass.
  useLayoutEffect(() => {
    const origins = pending.current,
      container = list.current;
    if (!origins || !container) return;
    pending.current = null;
    const bounds = container.getBoundingClientRect();
    const cards = Array.from(
      container.querySelectorAll<HTMLElement>(selector),
      (card) => ({ card, rect: card.getBoundingClientRect() }),
    );
    for (const { card, rect } of cards) {
      const id = card.dataset.slideId!;
      const origin = origins.get(id)?.rect;
      origins.delete(id);
      if (!origin) {
        card.animate(
          [
            { opacity: 0, transform: "scale(.88)" },
            { opacity: 1, transform: "scale(1)" },
          ],
          motion,
        );
        continue;
      }
      const x = origin.left - rect.left,
        y = origin.top - rect.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
      card.animate(
        [
          { transform: "translate(" + x + "px," + y + "px)", zIndex: 4 },
          { transform: "translate(0,0)", zIndex: 4 },
        ],
        motion,
      );
    }

    // The model and Undo update immediately. Fade a noninteractive visual
    // copy of each removed thumbnail without keeping its menu or drag target.
    for (const { rect, card } of origins.values()) {
      if (rect.bottom < bounds.top || rect.top > bounds.bottom) continue;
      const tile = card
        .querySelector<HTMLElement>(".slide-tile")
        ?.cloneNode(true);
      if (!(tile instanceof HTMLElement)) continue;
      tile.inert = true;
      tile.setAttribute("aria-hidden", "true");
      tile.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
      Object.assign(tile.style, {
        position: "absolute",
        pointerEvents: "none",
        zIndex: 5,
        top: rect.top - bounds.top + container.scrollTop + "px",
        left: rect.left - bounds.left + "px",
        width: rect.width + "px",
        height: rect.height + "px",
      });
      container.append(tile);
      const exit = tile.animate(
        [
          { opacity: 1, transform: "scale(1)" },
          { opacity: 0, transform: "scale(.84)" },
        ],
        { ...motion, duration: 155 },
      );
      exit.onfinish = exit.oncancel = () => tile.remove();
    }
  });
  return { capture, restrictToList };
}
