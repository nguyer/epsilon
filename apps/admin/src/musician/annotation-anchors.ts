import type { StoredChartMark } from "@church/music-model";
import type { Mark } from "./annotations";
type Point = [number, number];
export type AnnotationGeometry = {
  width: number;
  height: number;
  font: number;
  rows: {
    row: number;
    start: number;
    end: number;
    left: number;
    top: number;
    width: number;
    height: number;
  }[];
};

export function measureAnnotationPage(
  layer: SVGSVGElement,
  font: number,
): AnnotationGeometry {
  const box = layer.getBoundingClientRect();
  const rows = [
    ...(layer.parentElement?.querySelectorAll<HTMLElement>(
      "[data-chart-row]",
    ) ?? []),
  ].map((node) => {
    const bounds = node.getBoundingClientRect();
    return {
      row: Number(node.dataset.chartRow),
      start: Number(node.dataset.chartStart ?? 0),
      end: Number(node.dataset.chartEnd ?? 1),
      left: bounds.left - box.left,
      top: bounds.top - box.top,
      width: bounds.width,
      height: bounds.height,
    };
  });
  return { width: box.width, height: box.height, font, rows };
}

const glyphWidth = (font: number) => font * 0.61;
const gap = (value: number, low: number, high: number) =>
  Math.max(low - value, value - high, 0);

export function anchorAnnotation(
  mark: Mark,
  page: number,
  pdf: boolean,
  geometry: AnnotationGeometry,
): StoredChartMark["anchor"] | undefined {
  if (pdf) return { kind: "pdf", page };
  const { width, height, font, rows } = geometry;
  if (!width || !height) return;
  const [x, y] = mark.kind === "text" ? mark.at : mark.points[0];
  const [px, py] = [x * width, y * height];
  let nearest = rows[0];
  let distance = Infinity;
  for (const row of rows) {
    const d = Math.hypot(
      gap(px, row.left, row.left + row.width),
      gap(py, row.top, row.top + row.height),
    );
    if (d < distance) {
      nearest = row;
      distance = d;
    }
  }
  if (!nearest) return;
  const char = Math.min(
    Math.max(0, Math.round((px - nearest.left) / glyphWidth(font))),
    Math.max(0, nearest.end - nearest.start - 1),
  );
  return {
    kind: "chart",
    row: nearest.row,
    column: nearest.start + char,
    origin: [nearest.left + char * glyphWidth(font), nearest.top],
    width,
    height,
    font,
  };
}

export function projectAnnotation(
  { anchor, mark }: StoredChartMark,
  page: number,
  geometry: AnnotationGeometry,
  chartRows: ReadonlyArray<ReadonlyArray<{ start: number; page: number }>>,
): Mark | undefined {
  if (anchor.kind === "pdf") return anchor.page === page ? mark : undefined;
  const { width, height, font, rows } = geometry;
  if (!width || !height) return;
  const fragments = chartRows[anchor.row + 1];
  const fragment =
    fragments?.find(
      ({ start }, i) =>
        start <= anchor.column &&
        (fragments[i + 1]?.start ?? Infinity) > anchor.column,
    ) ?? fragments?.[0];
  if (fragment?.page !== page) return;
  const row = rows.find(
    (row) => row.row === anchor.row && row.start === fragment.start,
  );
  if (!row) return;
  const char = Math.max(
    0,
    Math.min(row.end - row.start - 1, anchor.column - row.start),
  );
  const scale = font / anchor.font;
  const origin: Point = [row.left + char * glyphWidth(font), row.top];
  const move = ([x, y]: Point): Point => [
    (origin[0] + (x * anchor.width - anchor.origin[0]) * scale) / width,
    (origin[1] + (y * anchor.height - anchor.origin[1]) * scale) / height,
  ];
  if (mark.kind === "text") {
    const [x, y] = move(mark.at);
    return {
      ...mark,
      at: [Math.max(0, Math.min(0.94, x)), Math.max(0.02, Math.min(0.99, y))],
    };
  }
  const points = mark.points.map(move);
  const bounds = points.reduce(
    ([left, top, right, bottom], [x, y]) => [
      Math.min(left, x),
      Math.min(top, y),
      Math.max(right, x),
      Math.max(bottom, y),
    ],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  const dx = bounds[0] < 0 ? -bounds[0] : Math.min(0, 1 - bounds[2]);
  const dy = bounds[1] < 0 ? -bounds[1] : Math.min(0, 1 - bounds[3]);
  return { ...mark, points: points.map(([x, y]) => [x + dx, y + dy]) };
}
