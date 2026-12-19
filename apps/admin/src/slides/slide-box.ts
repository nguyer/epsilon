import {
  fullSlideBox,
  slideHeight,
  slideWidth,
  type SlideBox,
} from "@church/slides-model";

type Axis = -1 | 1;
export type BoxHandle =
  "move" | "top-left" | "top-right" | "bottom-left" | "bottom-right";
type Guides = { x?: number; y?: number };
const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function boxPosition({ x, y, width, height }: SlideBox) {
  return {
    left: `${(100 * x) / slideWidth}%`,
    top: `${(100 * y) / slideHeight}%`,
    width: `${(100 * width) / slideWidth}%`,
    height: `${(100 * height) / slideHeight}%`,
  };
}

export function fitSlideMedia(
  ratio: number | undefined,
  box = fullSlideBox,
): SlideBox {
  if (!ratio || !Number.isFinite(ratio) || ratio <= 0) return box;
  const width = Math.min(box.width, box.height * ratio);
  const height = Math.min(box.height, box.width / ratio);
  return {
    x: box.x + (box.width - width) / 2,
    y: box.y + (box.height - height) / 2,
    width,
    height,
  };
}

function snap(value: number, size: number, distance: number) {
  const nearest = [0, size / 2, size].reduce((best, line) =>
    Math.abs(line - value) < Math.abs(best - value) ? line : best,
  );
  return Math.abs(nearest - value) <= distance ? nearest : undefined;
}

function moveAxis(
  value: number,
  length: number,
  limit: number,
  distance: number,
) {
  const start = clamp(value, 0, limit - length);
  let result = { start, guide: undefined as number | undefined };
  let displacement = Infinity;
  for (const offset of [0, length / 2, length]) {
    const guide = snap(start + offset, limit, distance);
    if (
      guide === undefined ||
      guide - offset < 0 ||
      guide - offset > limit - length
    )
      continue;
    if (Math.abs(guide - offset - start) < displacement) {
      displacement = Math.abs(guide - offset - start);
      result = { start: guide - offset, guide };
    }
  }
  return result;
}

function resizeAxis(
  start: number,
  length: number,
  limit: number,
  direction: Axis,
  centered: boolean,
  delta: number,
) {
  const anchor = centered
    ? start + length / 2
    : direction > 0
      ? start
      : start + length;
  const multiplier = centered ? 2 : 1;
  const maximum = centered
    ? 2 * Math.min(anchor, limit - anchor)
    : direction > 0
      ? limit - anchor
      : anchor;
  const position = (length: number) =>
    centered ? anchor - length / 2 : direction > 0 ? anchor : anchor - length;
  const edge = (length: number) => anchor + (direction * length) / multiplier;
  const midpoint = (length: number) => position(length) + length / 2;
  return {
    target: length + multiplier * direction * delta,
    maximum,
    position,
    guide: (length: number) =>
      snap(midpoint(length), limit, 0.001) ?? snap(edge(length), limit, 0.001),
    snapLength(
      length: number,
      minimum: number,
      maximum: number,
      tolerance: number,
    ) {
      const edgeGuide = snap(edge(length), limit, tolerance);
      const centerGuide = centered
        ? undefined
        : snap(midpoint(length), limit, tolerance);
      const candidates = [
        edgeGuide === undefined
          ? undefined
          : direction * (edgeGuide - anchor) * multiplier,
        centerGuide === undefined
          ? undefined
          : direction * (centerGuide - anchor) * 2,
      ];
      return candidates
        .filter(
          (candidate): candidate is number =>
            candidate !== undefined &&
            candidate >= minimum &&
            candidate <= maximum,
        )
        .sort((a, b) => Math.abs(a - length) - Math.abs(b - length))[0];
    },
  };
}

export function adjustSlideBox(
  original: SlideBox,
  handle: BoxHandle,
  dx: number,
  dy: number,
  {
    ratio,
    centered = false,
    tolerance = 10,
  }: { ratio?: number; centered?: boolean; tolerance?: number } = {},
): { bounds: SlideBox; guides: Guides } {
  if (handle === "move") {
    const x = moveAxis(original.x + dx, original.width, slideWidth, tolerance);
    const y = moveAxis(
      original.y + dy,
      original.height,
      slideHeight,
      tolerance,
    );
    return {
      bounds: { ...original, x: x.start, y: y.start },
      guides: { x: x.guide, y: y.guide },
    };
  }
  const horizontal = resizeAxis(
    original.x,
    original.width,
    slideWidth,
    handle.endsWith("right") ? 1 : -1,
    centered,
    dx,
  );
  const vertical = resizeAxis(
    original.y,
    original.height,
    slideHeight,
    handle.startsWith("bottom") ? 1 : -1,
    centered,
    dy,
  );
  const minWidth = Math.min(20, original.width);
  const minHeight = Math.min(20, original.height);
  let width: number, height: number;
  if (ratio && Number.isFinite(ratio) && ratio > 0) {
    const maximum = Math.min(horizontal.maximum, vertical.maximum * ratio);
    const minimum = Math.min(maximum, Math.max(minWidth, minHeight * ratio));
    const target =
      horizontal.target +
      (vertical.target - horizontal.target / ratio) / (ratio + 1 / ratio);
    const projected = clamp(target, minimum, maximum);
    const x = horizontal.snapLength(projected, minimum, maximum, tolerance);
    const y = vertical.snapLength(
      projected / ratio,
      minimum / ratio,
      maximum / ratio,
      tolerance,
    );
    const fromY = y === undefined ? undefined : y * ratio;
    width =
      x !== undefined &&
      (fromY === undefined ||
        Math.abs(x - projected) <= Math.abs(fromY - projected))
        ? x
        : (fromY ?? projected);
    height = width / ratio;
  } else {
    const minimumX = Math.min(minWidth, horizontal.maximum);
    const minimumY = Math.min(minHeight, vertical.maximum);
    const projectedX = clamp(horizontal.target, minimumX, horizontal.maximum);
    const projectedY = clamp(vertical.target, minimumY, vertical.maximum);
    width =
      horizontal.snapLength(
        projectedX,
        minimumX,
        horizontal.maximum,
        tolerance,
      ) ?? projectedX;
    height =
      vertical.snapLength(projectedY, minimumY, vertical.maximum, tolerance) ??
      projectedY;
  }
  return {
    bounds: {
      x: horizontal.position(width),
      y: vertical.position(height),
      width,
      height,
    },
    guides: {
      x: horizontal.guide(width),
      y: vertical.guide(height),
    },
  };
}
