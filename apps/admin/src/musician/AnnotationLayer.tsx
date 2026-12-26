import { appStorage } from "../platform/preferences";
import { t as tr } from "../i18n";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { AppIcon } from "../AppIcon";
import { isPenHover } from "../input-modality";
import { Modal, ModalPresence } from "../slides/Modal";
import { annotationSaveQueue, readNotes, type Mark } from "./annotations";
import type { StoredChartMark } from "@church/music-model";
import type { layoutChart } from "./chord-chart";
import { chartNoteId, type ChartNoteDocument } from "./chart-note-store";
import {
  anchorAnnotation,
  measureAnnotationPage,
  projectAnnotation,
  type AnnotationGeometry,
} from "./annotation-anchors";

export type Tool = "text" | "pen" | "highlight" | "erase";
export type AnnotationOptions = {
  enabled: boolean;
  tool: Tool;
  text: string;
  penColor: string;
  highlightColor: string;
  penThickness: number;
  highlightThickness: number;
};
type Stroke = Extract<Mark, { points: unknown }>;
type Gesture = { id: number; pointerType: string } & (
  { kind: "draw"; mark: Stroke } | { kind: "erase"; erased: Set<string> }
);
export function AnnotationLayer({
  noteDocument,
  legacyKey,
  page,
  layout,
  width,
  height,
  actionsHost,
  enabled,
  tool,
  text,
  penColor,
  highlightColor,
  penThickness,
  highlightThickness,
}: {
  noteDocument: ChartNoteDocument;
  legacyKey: string;
  page: number;
  layout: ReturnType<typeof layoutChart> | null;
  width: number;
  height: number;
  actionsHost?: HTMLDivElement | null;
} & AnnotationOptions) {
  const layer = useRef<SVGSVGElement>(null);
  const [geometry, setGeometry] = useState<AnnotationGeometry | null>(null);
  const [clearSelection, setClearSelection] = useState<Set<string> | null>(
    null,
  );
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [erased, setErased] = useState<Set<string> | null>(null);
  const [past, setPast] = useState<
    { added: string[]; removed: StoredChartMark[] }[]
  >([]);
  const { records, error } = useSyncExternalStore(
    noteDocument.subscribe,
    noteDocument.snapshot,
    noteDocument.snapshot,
  );
  const draftFrame = useRef<number | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const queue = useMemo(
    () => annotationSaveQueue<true>(noteDocument.flush),
    [noteDocument],
  );
  const font = layout?.font ?? 18;
  const isPdf = !layout;
  useEffect(() => {
    const surface = layer.current;
    if (!enabled || !surface) return;
    function keepDrawingInCharts(event: TouchEvent) {
      // WebKit can hand rapid Pencil contacts to Scribble even on an SVG.
      // Claim stylus touches on this surface only. Toolbar taps and text input keep their defaults.
      if (
        event.cancelable &&
        Array.from(event.changedTouches).some(
          (contact) =>
            (contact as Touch & { touchType?: string }).touchType === "stylus",
        )
      )
        event.preventDefault();
    }
    const options = { passive: false };
    surface.addEventListener("touchstart", keepDrawingInCharts, options);
    surface.addEventListener("touchmove", keepDrawingInCharts, options);
    return () => {
      surface.removeEventListener("touchstart", keepDrawingInCharts);
      surface.removeEventListener("touchmove", keepDrawingInCharts);
    };
  }, [enabled]);
  useLayoutEffect(() => {
    if (layer.current) setGeometry(measureAnnotationPage(layer.current, font));
  }, [layout?.signature, page, width, height, font]);
  useEffect(() => {
    if (
      !geometry?.width ||
      !geometry.height ||
      noteDocument.importedLegacy(legacyKey)
    )
      return;
    try {
      const legacy = readNotes(appStorage(), legacyKey);
      noteDocument.importLegacy(
        legacyKey,
        legacy.flatMap((mark) => {
          const anchor = anchorAnnotation(mark, page, isPdf, geometry);
          return anchor ? [{ id: chartNoteId(), anchor, mark }] : [];
        }),
      );
    } catch {
      // Leave the original value available for recovery.
    }
  }, [geometry, legacyKey, noteDocument, page, isPdf]);
  useEffect(() => {
    const flushWhenHidden = () => {
      if (document.visibilityState === "hidden") queue.flush();
    };
    window.addEventListener("pagehide", queue.flush);
    document.addEventListener("visibilitychange", flushWhenHidden);
    return () => {
      window.removeEventListener("pagehide", queue.flush);
      document.removeEventListener("visibilitychange", flushWhenHidden);
      if (draftFrame.current !== null) {
        cancelAnimationFrame(draftFrame.current);
        draftFrame.current = null;
      }
      queue.flush();
    };
  }, [queue]);
  const visible = useMemo(
    () =>
      records.flatMap((entry) => {
        if (!geometry) return [];
        const mark = projectAnnotation(
          entry,
          page,
          geometry,
          layout?.chartRows ?? [],
        );
        return mark ? [{ id: entry.id, mark }] : [];
      }),
    [records, geometry, layout?.chartRows, page],
  );
  function commit(put: StoredChartMark[], remove: ReadonlySet<string>) {
    if (!put.length && !remove.size) return;
    const removed = noteDocument
      .snapshot()
      .records.filter(({ id }) => remove.has(id));
    setPast((history) => [
      ...history.slice(-49),
      { added: put.map(({ id }) => id), removed },
    ]);
    noteDocument.edit(put, [...remove]);
    queue.enqueue(true);
  }
  function addMark(mark: Mark) {
    if (!geometry) return;
    const anchor = anchorAnnotation(mark, page, isPdf, geometry);
    if (anchor) commit([{ id: chartNoteId(), mark, anchor }], new Set());
  }
  function undo() {
    const previous = past.at(-1);
    if (!previous || gesture.current) return;
    setPast(past.slice(0, -1));
    noteDocument.edit(previous.removed, previous.added);
    queue.enqueue(true);
  }
  function eraseAt(event: PointerEvent<SVGSVGElement>, visited: Set<string>) {
    const svg = event.currentTarget;
    const target = svg.ownerDocument
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest("[data-annotation-id]");
    const id = target?.getAttribute("data-annotation-id");
    if (!target || !svg.contains(target) || !id || visited.has(id)) return;
    visited.add(id);
    setErased(new Set(visited));
  }
  function begin(event: PointerEvent<SVGSVGElement>) {
    if (
      !enabled ||
      !geometry ||
      (!event.isPrimary && event.pointerType !== "pen") ||
      event.button !== 0
    )
      return;
    start(event);
  }
  function start(event: PointerEvent<SVGSVGElement>) {
    const active = gesture.current;
    if (active) {
      // A new pen contact can arrive after a missing lift, or while a palm rests on the display.
      if (
        event.pointerType !== "pen" ||
        (active.pointerType !== "pen" && active.pointerType !== "touch")
      )
        return;
      interrupt(active);
    }
    event.stopPropagation();
    const box = event.currentTarget.getBoundingClientRect();
    if (tool === "text") {
      const note = text.trim();
      if (note)
        addMark({
          kind: "text",
          at: point(event, box),
          text: note,
          color: "#1b1b1b",
        });
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError")
        throw error;
    }
    const pointerType = event.pointerType;
    queue.pause();
    if (tool === "erase") {
      const visited = new Set<string>();
      gesture.current = {
        id: event.pointerId,
        pointerType,
        kind: "erase",
        erased: visited,
      };
      eraseAt(event, visited);
      return;
    }
    const mark = {
      kind: tool,
      points: [point(event, box)],
      color: tool === "pen" ? penColor : highlightColor,
      thickness: tool === "pen" ? penThickness : highlightThickness,
    };
    gesture.current = { id: event.pointerId, pointerType, kind: "draw", mark };
    setDraft(mark);
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const current = gesture.current;
    if (current?.id === event.pointerId && isPenHover(event)) {
      interrupt(current);
      return;
    }
    if (!current || current.id !== event.pointerId) {
      if (
        enabled &&
        geometry &&
        (tool === "pen" || tool === "highlight") &&
        event.pointerType === "pen" &&
        event.buttons & 1
      ) {
        // A delivered contact sample can start a stroke even if its pointerdown was dropped.
        start(event);
      }
      return;
    }
    event.stopPropagation();
    if (current.kind === "erase") eraseAt(event, current.erased);
    else {
      const box = event.currentTarget.getBoundingClientRect();
      const samples = event.nativeEvent.getCoalescedEvents?.();
      for (const sample of samples?.length ? samples : [event])
        appendPoint(current.mark, point(sample, box));
      if (draftFrame.current === null)
        draftFrame.current = requestAnimationFrame(() => {
          draftFrame.current = null;
          if (gesture.current === current)
            setDraft({ ...current.mark, points: [...current.mark.points] });
        });
    }
  }
  function clearGesture() {
    gesture.current = null;
    if (draftFrame.current !== null) cancelAnimationFrame(draftFrame.current);
    draftFrame.current = null;
    setDraft(null);
    setErased(null);
    queue.resume();
  }
  function interrupt(current: Gesture) {
    if (current.pointerType === "pen" && current.kind === "draw")
      addMark({ ...current.mark });
    clearGesture();
  }
  function cancel(event: PointerEvent<SVGSVGElement>) {
    const current = gesture.current;
    if (current?.id !== event.pointerId) return;
    if (
      event.type === "lostpointercapture" &&
      event.currentTarget.hasPointerCapture(event.pointerId)
    )
      return;
    interrupt(current);
  }
  function end(event: PointerEvent<SVGSVGElement>) {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    event.stopPropagation();
    if (current.kind === "draw") {
      appendPoint(
        current.mark,
        point(event, event.currentTarget.getBoundingClientRect()),
      );
      addMark({ ...current.mark });
    } else if (current.erased.size) {
      commit([], current.erased);
    }
    clearGesture();
  }
  const eraseMode = enabled && tool === "erase";
  return (
    <>
      <svg
        className="annotation-highlights"
        aria-hidden="true"
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
      >
        {visible.map(
          ({ id, mark }) =>
            mark.kind === "highlight" &&
            !erased?.has(id) && (
              <AnnotationMark key={id} mark={mark} eraseMode={false} />
            ),
        )}
        {draft?.kind === "highlight" && (
          <AnnotationMark mark={draft} eraseMode={false} />
        )}
      </svg>
      <svg
        ref={layer}
        className={"annotation-layer " + (enabled ? "editing" : "turn")}
        viewBox="0 0 1000 1000"
        preserveAspectRatio="none"
        aria-label={tr("Music annotations")}
        onPointerDown={begin}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        {visible.map(
          ({ id, mark }) =>
            !erased?.has(id) &&
            (mark.kind !== "highlight" || eraseMode) && (
              <g
                key={id}
                data-annotation-id={id}
                opacity={mark.kind === "highlight" ? 0 : undefined}
              >
                <AnnotationMark mark={mark} eraseMode={eraseMode} />
              </g>
            ),
        )}
        {draft && draft.kind !== "highlight" && (
          <AnnotationMark mark={draft} eraseMode={false} />
        )}
      </svg>
      {actionsHost &&
        createPortal(
          <>
            <button
              type="button"
              className="secondary"
              aria-label={tr("Undo")}
              title={tr("Undo")}
              disabled={!enabled || !past.length}
              onClick={undo}
            >
              <AppIcon name="undo" />
            </button>
            <button
              type="button"
              className="secondary"
              aria-label={tr("Clear page annotations")}
              title={tr("Clear page annotations")}
              disabled={!enabled || !visible.length}
              onClick={() => {
                if (!gesture.current)
                  setClearSelection(new Set(visible.map(({ id }) => id)));
              }}
            >
              <AppIcon name="trash" />
            </button>
            {error && <p role="alert">{error}</p>}
          </>,
          actionsHost,
        )}
      <ModalPresence>
        {clearSelection && (
          <Modal
            title={tr("Clear page annotations?")}
            close={() => setClearSelection(null)}
            alert
          >
            <p>{tr("Clear all marks on this page?")}</p>
            <div className="modal-actions">
              <button
                className="secondary"
                type="button"
                autoFocus
                onClick={() => setClearSelection(null)}
              >
                {tr("Cancel")}
              </button>
              <button
                className="delete-service-item"
                type="button"
                onClick={() => {
                  commit([], clearSelection);
                  setClearSelection(null);
                }}
              >
                {tr("Clear page annotations")}
              </button>
            </div>
          </Modal>
        )}
      </ModalPresence>
    </>
  );
}

function point(
  sample: { clientX: number; clientY: number },
  box: DOMRect,
): [number, number] {
  return [
    Math.min(
      1,
      Math.max(0, (sample.clientX - box.left) / Math.max(1, box.width)),
    ),
    Math.min(
      1,
      Math.max(0, (sample.clientY - box.top) / Math.max(1, box.height)),
    ),
  ];
}

function appendPoint(mark: Stroke, next: [number, number]) {
  const last = mark.points.at(-1);
  if (
    mark.points.length < 5000 &&
    (last?.[0] !== next[0] || last?.[1] !== next[1])
  )
    mark.points.push(next);
}

const AnnotationMark = memo(function AnnotationMark({
  mark,
  eraseMode,
}: {
  mark: Mark;
  eraseMode: boolean;
}) {
  if (mark.kind === "text")
    return (
      <text
        x={mark.at[0] * 1000}
        y={mark.at[1] * 1000}
        fill={mark.color}
        fontSize="20"
        fontFamily="sans-serif"
        stroke={eraseMode ? "transparent" : undefined}
        strokeWidth={eraseMode ? 14 : undefined}
      >
        {mark.text}
      </text>
    );
  const width = mark.thickness ?? (mark.kind === "highlight" ? 24 : 2.5);
  const opacity = mark.kind === "highlight" ? 0.3 : 1;
  const [x, y] = mark.points[0];
  if (mark.points.length === 1)
    return (
      <circle
        cx={x * 1000}
        cy={y * 1000}
        r={width / 2}
        fill={mark.color}
        opacity={opacity}
        stroke={eraseMode ? "transparent" : undefined}
        strokeWidth={eraseMode ? 18 : undefined}
      />
    );
  const points = mark.points
    .map(([x, y]) => String(x * 1000) + "," + String(y * 1000))
    .join(" ");
  return (
    <>
      {eraseMode && (
        <polyline
          points={points}
          fill="none"
          stroke="transparent"
          strokeWidth={width + 18}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      <polyline
        points={points}
        fill="none"
        stroke={mark.color}
        strokeWidth={width}
        opacity={opacity}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  );
});
