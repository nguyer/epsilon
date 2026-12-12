import { useEffect, useId, useRef, useState } from "react";
import { t as tr } from "../i18n";
import { AppIcon } from "../AppIcon";
import type { AnnotationOptions, Tool } from "./AnnotationLayer";

const tools = [
  { tool: "pen", icon: "edit", label: "Pen" },
  { tool: "highlight", icon: "highlight", label: "Highlighter" },
  { tool: "erase", icon: "eraser", label: "Eraser" },
  { tool: "text", icon: "text", label: "Text" },
] as const satisfies readonly { tool: Tool; icon: string; label: string }[];

type Position = { left: number; top: number };
function keepInView(position: Position, panel: HTMLElement): Position {
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0,
    top = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? window.innerWidth,
    height = viewport?.height ?? window.innerHeight;
  return {
    left: Math.max(
      left,
      Math.min(position.left, left + width - panel.offsetWidth),
    ),
    top: Math.max(
      top,
      Math.min(position.top, top + height - panel.offsetHeight),
    ),
  };
}

export function AnnotationMenu({
  options,
  disabled,
  change,
  actionsRef,
}: {
  options: AnnotationOptions;
  disabled: boolean;
  change: (update: Partial<AnnotationOptions>) => void;
  actionsRef: (node: HTMLDivElement | null) => void;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const {
    enabled,
    tool,
    text,
    penColor,
    highlightColor,
    penThickness,
    highlightThickness,
  } = options;
  const floating = position !== null;
  useEffect(() => {
    const node = panel.current;
    if (!enabled || !floating || !node) return;
    const adjust = () =>
      setPosition((previous) => {
        if (!previous) return previous;
        const next = keepInView(previous, node);
        return next.left === previous.left && next.top === previous.top
          ? previous
          : next;
      });
    const viewport = window.visualViewport;
    const observer = new ResizeObserver(adjust);
    observer.observe(node);
    window.addEventListener("resize", adjust);
    viewport?.addEventListener("resize", adjust);
    viewport?.addEventListener("scroll", adjust);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", adjust);
      viewport?.removeEventListener("resize", adjust);
      viewport?.removeEventListener("scroll", adjust);
    };
  }, [enabled, floating]);
  const highlighting = tool === "highlight";
  const thickness = highlighting ? highlightThickness : penThickness;
  const canPickColor = !disabled && (tool === "pen" || tool === "highlight");
  return (
    <div className="charts-tool-popout">
      <button
        type="button"
        className="secondary toolbar-icon-button charts-tool-toggle"
        aria-label={tr("Annotations")}
        title={tr("Annotations")}
        data-active={enabled}
        aria-pressed={enabled}
        aria-expanded={enabled}
        aria-controls={id}
        disabled={disabled && !enabled}
        onClick={() => {
          if (!enabled) {
            drag.current = null;
            setPosition(null);
          }
          change({ enabled: !enabled });
        }}
      >
        <AppIcon name="edit" />
      </button>
      <div
        id={id}
        ref={panel}
        className="charts-tool-panel charts-annotation-popup animated-popout"
        data-floating={floating}
        style={position ?? undefined}
        inert={!enabled}
        role="group"
        aria-label={tr("Annotations")}
      >
        <div className="charts-annotation-tools">
          <button
            type="button"
            className="secondary charts-annotation-grip"
            data-annotation-grip
            aria-label={tr("Move annotation toolbar")}
            title={tr("Move annotation toolbar")}
            onPointerDown={(event) => {
              const node = panel.current;
              if (!node || event.button !== 0 || drag.current) return;
              const bounds = node.getBoundingClientRect();
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = {
                pointerId: event.pointerId,
                offsetX: event.clientX - bounds.left,
                offsetY: event.clientY - bounds.top,
              };
            }}
            onPointerMove={(event) => {
              const node = panel.current;
              const gesture = drag.current;
              if (!node || gesture?.pointerId !== event.pointerId) return;
              setPosition(
                keepInView(
                  {
                    left: event.clientX - gesture.offsetX,
                    top: event.clientY - gesture.offsetY,
                  },
                  node,
                ),
              );
            }}
            onLostPointerCapture={(event) => {
              if (drag.current?.pointerId === event.pointerId)
                drag.current = null;
            }}
            onKeyDown={(event) => {
              const node = panel.current;
              if (!node) return;
              if (event.key === "Home") {
                event.preventDefault();
                setPosition(null);
                return;
              }
              const dx =
                event.key === "ArrowLeft"
                  ? -16
                  : event.key === "ArrowRight"
                    ? 16
                    : 0;
              const dy =
                event.key === "ArrowUp"
                  ? -16
                  : event.key === "ArrowDown"
                    ? 16
                    : 0;
              if (!dx && !dy) return;
              event.preventDefault();
              const origin = position ?? node.getBoundingClientRect();
              setPosition(
                keepInView(
                  { left: origin.left + dx, top: origin.top + dy },
                  node,
                ),
              );
            }}
          >
            <AppIcon name="grip" />
          </button>
          {tools.map(({ tool: choice, icon, label }) => (
            <button
              key={choice}
              type="button"
              className="secondary"
              aria-label={tr(label)}
              title={tr(label)}
              aria-pressed={tool === choice}
              disabled={disabled}
              onClick={() => change({ tool: choice })}
            >
              <AppIcon name={icon} />
            </button>
          ))}
          <input
            type="color"
            aria-label={tr("Ink color")}
            title={tr("Ink color")}
            disabled={!canPickColor}
            value={tool === "highlight" ? highlightColor : penColor}
            onChange={(event) =>
              change(
                tool === "highlight"
                  ? { highlightColor: event.target.value }
                  : { penColor: event.target.value },
              )
            }
          />
          <div className="charts-annotation-page-actions" ref={actionsRef} />
          <button
            className="secondary charts-annotation-undo-fallback"
            type="button"
            aria-label={tr("Undo")}
            title={tr("Undo")}
            disabled
          >
            <AppIcon name="undo" />
          </button>
          <button
            className="secondary charts-annotation-undo-fallback"
            type="button"
            aria-label={tr("Clear page annotations")}
            title={tr("Clear page annotations")}
            disabled
          >
            <AppIcon name="trash" />
          </button>
        </div>
        {(tool === "pen" || highlighting) && (
          <label className="charts-annotation-thickness">
            <span>{tr("Stroke thickness")}</span>
            <output>{thickness}</output>
            <input
              type="range"
              min={highlighting ? 4 : 0.5}
              max={highlighting ? 64 : 12}
              step={highlighting ? 1 : 0.5}
              value={thickness}
              disabled={disabled}
              aria-label={tr("Stroke thickness")}
              onChange={(event) =>
                change(
                  highlighting
                    ? { highlightThickness: event.target.valueAsNumber }
                    : { penThickness: event.target.valueAsNumber },
                )
              }
            />
          </label>
        )}
        {tool === "text" && !disabled && (
          <label>
            {tr("Note")}
            <input
              type="text"
              maxLength={300}
              value={text}
              placeholder={tr("Type, then tap the music")}
              onChange={(event) => change({ text: event.target.value })}
            />
          </label>
        )}
      </div>
    </div>
  );
}
