import { elapsedTransition } from "./presentation-clock";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  type Watermark,
  type BackgroundTransition,
} from "@church/slides-model";
import { MediaLayer } from "./SlideBackground";
import {
  finishBackground,
  requestBackground,
  revealBackground,
  type BackgroundLayer,
} from "./background-state";

type WatermarkLayer = BackgroundLayer & { watermark?: Watermark };

export function SlideWatermark({
  watermark,
  startedAt,
  transition,
}: {
  watermark?: Watermark;
  startedAt?: number;
  transition?: BackgroundTransition;
}) {
  const key = watermark
    ? [
        watermark.image.id,
        watermark.corner,
        watermark.opacity,
        watermark.size,
        watermark.inset,
      ].join(":")
    : "none";
  const target = useRef(key);
  target.current = key;
  const duration =
    transition?.backgroundTransition === "cut"
      ? 0
      : (transition?.backgroundTransitionMs ?? 0);
  const sequential = transition?.backgroundTransition === "fade-through";
  const live = transition !== undefined;
  const [layers, setLayers] = useState<WatermarkLayer[]>([
    { key, color: "", watermark, visible: true },
  ]);
  useLayoutEffect(() => {
    if (!live) return;
    const animate =
      duration > 0 &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setLayers((current) =>
      requestBackground(
        current,
        {
          key,
          color: "",
          watermark,
          visible: !animate || !watermark,
          fadeMs: animate ? duration : 0,
          sequential,
        },
        animate,
      ),
    );
  }, [key, duration, sequential, live]);
  const incoming = layers.at(-1);
  const elapsed = useMemo(
    () => elapsedTransition(startedAt),
    [incoming?.key, incoming?.visible],
  );
  const fading = layers.length > 1 && incoming?.visible;
  useEffect(() => {
    if (!fading || !incoming) return;
    const timer = setTimeout(
      () => setLayers((current) => finishBackground(current, incoming.key)),
      Math.max(0, (incoming.fadeMs ?? 0) - elapsed) + 50,
    );
    return () => clearTimeout(timer);
  }, [fading, incoming]);
  const half =
    fading && incoming.sequential && layers.every((layer) => layer.watermark)
      ? (incoming.fadeMs ?? 0) / 2
      : 0;
  const rendered = live ? layers : [{ key, watermark, visible: true }];
  return (
    <div className="slide-watermark" aria-hidden="true">
      {rendered.map((layer) => {
        const value = layer.watermark;
        if (!value) return null;
        const entering = layer.key === incoming?.key;
        return (
          <div
            key={layer.key}
            className={
              live && fading
                ? entering
                  ? "background-reveal"
                  : "background-exit"
                : undefined
            }
            style={{
              opacity: layer.visible ? 1 : 0,
              animationDuration:
                (fading ? (incoming.fadeMs ?? 0) - half : 0) + "ms",
              animationDelay: fading
                ? String((entering ? half : 0) - elapsed) + "ms"
                : undefined,
            }}
          >
            <div
              className={"watermark-image " + value.corner}
              style={{
                width: value.size + "%",
                insetBlock: value.inset + "%",
                [value.corner.endsWith("right") ? "right" : "left"]:
                  value.inset + "%",
                opacity: value.opacity / 100,
              }}
            >
              <MediaLayer
                media={value.image}
                background={false}
                playing={live}
                silent
                onReady={() => {
                  if (live)
                    setLayers((current) =>
                      revealBackground(current, layer.key, target.current),
                    );
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
