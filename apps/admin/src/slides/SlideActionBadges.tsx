import { AppIcon } from "../AppIcon";
import { t as tr } from "../i18n";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import type { Slide, SlideTiming } from "@church/slides-model";

export function SlideActionBadges({
  audio,
  id,
  slide,
  timing,
  looped,
}: {
  audio: "start" | "stop" | null;
  id?: string;
  slide: Slide;
  timing?: SlideTiming;
  looped?: boolean;
}) {
  const advances = timing?.countdown
    ? timing.countdown.advance
    : slide.media?.kind === "video" &&
        timing?.videoEnd &&
        timing.videoEnd !== "hold"
      ? timing.videoEnd === "advance"
      : timing?.advanceSeconds !== undefined;
  return (
    <>
      {(advances || audio) && (
        <span className="slide-action-badges">
          {advances && (
            <Badge icon="forward" label={tr("Advances automatically")} />
          )}
          {audio && (
            <Badge
              id={id}
              icon={audio === "start" ? "play" : "stop"}
              label={tr(
                audio === "start"
                  ? "Starts audio when live"
                  : "Stops audio when live",
              )}
            />
          )}
        </span>
      )}
      {looped && (
        <span className="slide-action-badges slide-loop-badge">
          <Badge icon="loop" label={tr("In slide loop")} />
        </span>
      )}
    </>
  );
}

function Badge({
  icon,
  label,
  id,
}: {
  icon: string;
  label: string;
  id?: string;
}) {
  return (
    <span
      id={id}
      className="slide-action-badge"
      role="img"
      aria-label={label}
      title={label}
    >
      <AppIcon name={icon} />
    </span>
  );
}

export function SlideLoopTiles({
  tiles,
  range,
}: {
  tiles: ReactNode[];
  range?: { first: number; last: number };
}) {
  const group = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const grid = group.current;
    if (!grid) return;
    const update = () => {
      const first = grid.firstElementChild;
      const last = grid.lastElementChild;
      if (
        !(first instanceof HTMLElement) ||
        !(last instanceof HTMLElement) ||
        !grid.clientWidth
      )
        return;
      const { paddingRight, rowGap } = getComputedStyle(grid);
      const end = Math.min(
        grid.clientWidth,
        last.offsetLeft + last.offsetWidth + Number.parseFloat(paddingRight),
      );
      const singleRow = first.offsetTop === last.offsetTop;
      const tail = singleRow
        ? 0
        : last.offsetTop - (Number.parseFloat(rowGap) || 0) / 2;
      grid.style.setProperty("--loop-tail-end", end + "px");
      grid.style.setProperty("--loop-tail-start", tail + "px");
      grid.style.setProperty(
        "--loop-unused-width",
        grid.clientWidth - end + "px",
      );
      grid.toggleAttribute("data-single-row", singleRow);
    };
    const observer = new ResizeObserver(update);
    observer.observe(grid);
    update();
    return () => observer.disconnect();
  }, [range?.first, range?.last]);
  if (!range) return tiles;
  return (
    <>
      {tiles.slice(0, range.first)}
      <div
        ref={group}
        className="slide-loop-group"
        role="group"
        aria-label={tr("Slide loop")}
      >
        {tiles.slice(range.first, range.last + 1)}
      </div>
      {tiles.slice(range.last + 1)}
    </>
  );
}
