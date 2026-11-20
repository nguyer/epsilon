import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { AnnotationLayer, type Tool } from "./AnnotationLayer";
import type { PageTransition } from "./page-transition";
import { chartsShortcut } from "./shortcuts";
import { ChartContent } from "./ChartContent";
import { completesPageSwipe } from "./page-gesture";
import { readerPage } from "./reader-page";
import { layoutChart } from "./chord-chart";
GlobalWorkerOptions.workerSrc = workerUrl;
type NeighborPage = {
  chart: string;
  resourceId: string | null;
  identity: string;
  title: string;
  arrangementInfo: string;
};
export function MusicPage({
  resourceId,
  previewOnly = false,
  onReady,
  previousPage,
  nextPage,
  transition,
  chart,
  identity,
  title,
  arrangementInfo,
  firstPage,
  onPage,
  nextSong,
  previousSong,
  hasNextSong,
  hasPreviousSong,
  tool,
  text,
  color,
  penOnly,
}: {
  resourceId: string | null;
  previewOnly?: boolean;
  onReady?: (paper: HTMLDivElement) => void;
  previousPage?: NeighborPage;
  nextPage?: NeighborPage;
  transition: PageTransition;
  chart: string;
  identity: string;
  title: string;
  arrangementInfo: string;
  firstPage: number;
  onPage?: (page: number) => void;
  nextSong: () => void;
  previousSong: () => void;
  hasNextSong: boolean;
  hasPreviousSong: boolean;
  tool: Tool;
  text: string;
  color: string;
  penOnly: boolean;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null),
    [page, setPage] = useState(firstPage),
    [error, setError] = useState("");
  const [rendering, setRendering] = useState(false),
    [ratio, setRatio] = useState(1 / Math.SQRT2),
    [size, setSize] = useState({ width: 0, height: 0 });
  const paper = useRef<HTMLDivElement>(null),
    previewPaper = useRef<HTMLDivElement>(null),
    previewCanvas = useRef<HTMLCanvasElement>(null);
  const [dragDirection, setDragDirection] = useState<number | null>(null);
  const measured = size.width > 0 && size.height > 0;
  const [pdfReady, setPdfReady] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null),
    frame = useRef<HTMLDivElement>(null),
    swipe = useRef<{
      x: number;
      y: number;
      id: number;
      lastX: number;
      lastAt: number;
      velocity: number;
      dragging: boolean;
      direction: number;
    } | null>(null);
  const [neighborsEnabled, setNeighborsEnabled] = useState(!transition.running);
  useEffect(() => {
    const abort = new AbortController();
    void transition
      .whenIdle(abort.signal)
      .then(() => setNeighborsEnabled(true))
      .catch(() => {});
    return () => abort.abort();
  }, [transition]);
  const layout = useMemo(
    () => layoutChart(measured ? chart : "", size.width, size.height),
    [chart, size.width, size.height],
  );
  const count = resourceId ? (pdf?.numPages ?? 0) : layout.pages.length;
  const safePage = readerPage(page, count);
  useEffect(() => {
    if (!resourceId) return;
    const task = getDocument({
      url: `/api/resources/${resourceId}`,
      cMapUrl: "/assets/pdfjs/cmaps/",
      standardFontDataUrl: "/assets/pdfjs/standard_fonts/",
      wasmUrl: "/assets/pdfjs/wasm/",
      iccUrl: "/assets/pdfjs/iccs/",
    });
    let active = true;
    task.promise
      .then((doc) => {
        if (active) {
          setPdf(doc);
        }
      })
      .catch((e) => {
        if (active) setError(`Cannot open this PDF: ${e.message}`);
      });
    return () => {
      active = false;
      void task.destroy();
    };
  }, [resourceId]);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    const measure = () => {
      const bounds = node.getBoundingClientRect();
      const next = {
        width: Math.floor(bounds.width),
        height: Math.floor(bounds.height),
      };
      if (next.width > 0 && next.height > 0)
        setSize((previous) =>
          previous.width === next.width && previous.height === next.height
            ? previous
            : next,
        );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let active = true;
    let cancel: () => void = () => {};
    setRendering(true);
    setError("");
    void pdf
      .getPage(safePage + 1)
      .then((pdfPage) => {
        if (!active || !canvas.current) return;
        const viewport = pdfPage.getViewport({ scale: 1 });
        setRatio(viewport.width / viewport.height);
        const scale =
          Math.min(size.width / viewport.width, size.height / viewport.height) *
          Math.min(window.devicePixelRatio || 1, 2);
        const scaled = pdfPage.getViewport({ scale: Math.max(0.1, scale) });
        const target = canvas.current;
        target.width = scaled.width;
        target.height = scaled.height;
        const task = pdfPage.render({ canvas: target, viewport: scaled });
        cancel = () => task.cancel();
        return task.promise;
      })
      .then(() => {
        if (active) {
          setRendering(false);
          setPdfReady(`${safePage}:${size.width}:${size.height}`);
        }
      })
      .catch((e) => {
        if (active) {
          setRendering(false);
          setError(`Cannot render this page: ${e.message}`);
        }
      });
    return () => {
      active = false;
      cancel();
    };
  }, [pdf, safePage, size]);
  useEffect(() => {
    if (measured && count) onPage?.(safePage);
  }, [measured, safePage, count]);
  useEffect(() => {
    if (error && !previewOnly) transition.cancel();
  }, [error, previewOnly, transition]);
  useLayoutEffect(() => {
    if (
      !measured ||
      error ||
      (resourceId && pdfReady !== `${safePage}:${size.width}:${size.height}`)
    )
      return;
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        if (previewOnly) {
          if (paper.current) onReady?.(paper.current);
        } else void transition.commit(paper.current);
      });
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [
    previewOnly,
    onReady,
    measured,
    error,
    resourceId,
    pdfReady,
    page,
    size.width,
    size.height,
    safePage,
    transition,
  ]);
  const canTurn = (direction: number) =>
    (safePage + direction >= 0 && safePage + direction < count) ||
    (direction < 0 ? hasPreviousSong : hasNextSong);
  const turn = (direction: number, prepared = false) => {
    if (!measured || !count || rendering || (transition.running && !prepared))
      return;
    const target = safePage + direction;
    if ((target < 0 && !hasPreviousSong) || (target >= count && !hasNextSong))
      return;
    if (!prepared && !transition.begin(paper.current, direction)) return;
    if (target < 0) {
      if (hasPreviousSong) previousSong();
    } else if (target >= count) {
      if (hasNextSong) nextSong();
    } else setPage(target);
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const shortcut = chartsShortcut(event);
      if (shortcut !== "previous" && shortcut !== "next") return;
      event.preventDefault();
      turn(shortcut === "previous" ? -1 : 1);
    };
    if (previewOnly) return;
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [
    previewOnly,
    measured,
    count,
    safePage,
    rendering,
    transition,
    hasNextSong,
    hasPreviousSong,
    nextSong,
    previousSong,
  ]);
  const previewPage = dragDirection === null ? -1 : safePage + dragDirection;
  useLayoutEffect(() => {
    if (dragDirection !== null && !resourceId)
      transition.showPreview(previewPaper.current);
  }, [dragDirection, safePage, layout, resourceId, transition]);
  useEffect(() => {
    if (
      dragDirection === null ||
      !resourceId ||
      !pdf ||
      previewPage < 0 ||
      previewPage >= count ||
      !previewCanvas.current
    )
      return;
    let active = true,
      cancel = () => {};
    void pdf
      .getPage(previewPage + 1)
      .then((pdfPage) => {
        if (!active || !previewCanvas.current || !paper.current) return;
        const bounds = paper.current.getBoundingClientRect(),
          base = pdfPage.getViewport({ scale: 1 });
        const scale =
          Math.min(bounds.width / base.width, bounds.height / base.height) *
          Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: Math.max(0.1, scale) }),
          target = previewCanvas.current;
        target.width = viewport.width;
        target.height = viewport.height;
        const task = pdfPage.render({ canvas: target, viewport });
        cancel = () => task.cancel();
        return task.promise;
      })
      .then(() => {
        if (active) transition.showPreview(previewPaper.current);
      })
      .catch(() => {});
    return () => {
      active = false;
      cancel();
    };
  }, [dragDirection, previewPage, count, pdf, resourceId, transition, size]);
  const width = Math.max(100, Math.min(size.width, size.height * ratio));
  return (
    <section className="music-reader" aria-label="Music pages">
      {error && (
        <p className="error" role="alert">
          {error} <button onClick={nextSong}>Next song</button>
        </p>
      )}
      {!previewOnly &&
        neighborsEnabled &&
        [previousPage, nextPage].map(
          (neighbor, n) =>
            neighbor && (
              <div
                className="neighbor-page-source"
                aria-hidden="true"
                key={`${n}:${neighbor.identity}:${neighbor.resourceId}`}
              >
                <MusicPage
                  {...neighbor}
                  transition={transition}
                  previewOnly
                  firstPage={n === 0 ? -1 : 0}
                  onReady={(node) => {
                    if (
                      dragDirection === (n === 0 ? -1 : 1) &&
                      (previewPage < 0 || previewPage >= count)
                    )
                      transition.showPreview(node);
                  }}
                  nextSong={() => {}}
                  previousSong={() => {}}
                  hasNextSong={false}
                  hasPreviousSong={false}
                  tool="turn"
                  text=""
                  color={color}
                  penOnly
                />
              </div>
            ),
        )}
      <div
        ref={frame}
        className="music-frame"
        onPointerDown={(e) => {
          if (
            previewOnly ||
            tool !== "turn" ||
            !e.isPrimary ||
            (e.target as Element).closest("button, input, select, a")
          )
            return;
          if (e.button !== 0 || !measured || rendering || !count) return;
          swipe.current = {
            x: e.clientX,
            y: e.clientY,
            id: e.pointerId,
            lastX: e.clientX,
            lastAt: performance.now(),
            velocity: 0,
            dragging: false,
            direction: 1,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const gesture = swipe.current;
          if (!gesture || gesture.id !== e.pointerId) return;
          const delta = e.clientX - gesture.x,
            vertical = e.clientY - gesture.y,
            now = performance.now(),
            direction = delta < 0 ? 1 : -1;
          if (
            !gesture.dragging &&
            Math.abs(delta) > 8 &&
            Math.abs(delta) > Math.abs(vertical) * 1.2
          ) {
            gesture.dragging = transition.startDrag(paper.current, direction);
            if (gesture.dragging) {
              setNeighborsEnabled(true);
              gesture.direction = direction;
              setDragDirection(direction);
            }
          }
          const elapsed = now - gesture.lastAt;
          if (elapsed > 0)
            gesture.velocity = (e.clientX - gesture.lastX) / elapsed;
          gesture.lastX = e.clientX;
          gesture.lastAt = now;
          if (gesture.dragging) {
            e.preventDefault();
            transition.dragTo(delta, direction, canTurn(direction));
            if (gesture.direction !== direction) {
              gesture.direction = direction;
              setDragDirection(direction);
            }
          }
        }}
        onPointerUp={(e) => {
          const gesture = swipe.current;
          swipe.current = null;
          if (!gesture || gesture.id !== e.pointerId) return;
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.releasePointerCapture(e.pointerId);
          const delta = e.clientX - gesture.x,
            direction = delta < 0 ? 1 : -1;
          const velocity =
            performance.now() - gesture.lastAt < 100 ? gesture.velocity : 0;
          const completed =
            Math.abs(e.clientY - gesture.y) < Math.max(70, Math.abs(delta)) &&
            completesPageSwipe(delta, velocity, size.width, canTurn(direction));
          if (gesture.dragging) {
            transition.dragTo(delta, direction, canTurn(direction));
            setDragDirection(null);
            if (completed) {
              transition.finishDrag();
              turn(direction, true);
            } else void transition.snapBack();
          } else if (completed) turn(direction);
        }}
        onPointerCancel={() => {
          const gesture = swipe.current;
          swipe.current = null;
          setDragDirection(null);
          if (gesture?.dragging) void transition.snapBack();
        }}
        onLostPointerCapture={() => {
          const gesture = swipe.current;
          swipe.current = null;
          setDragDirection(null);
          if (gesture?.dragging) void transition.snapBack();
        }}
      >
        <div
          ref={paper}
          className={`music-paper ${resourceId ? "" : "chord-paper"}`}
          style={
            resourceId
              ? { width, height: width / ratio }
              : { width: "100%", height: "100%" }
          }
        >
          {resourceId ? (
            <canvas
              ref={canvas}
              aria-label={`Music PDF page ${safePage + 1}`}
            />
          ) : (
            <ChartContent
              layout={layout}
              pageIndex={safePage}
              title={title}
              arrangementInfo={arrangementInfo}
            />
          )}
          {!previewOnly && count > 0 && !rendering && !error && (
            <AnnotationLayer
              key={`${resourceId || `${identity}:${layout.signature}`}:${safePage}`}
              pageKey={`${resourceId || `${identity}:${layout.signature}`}:${safePage}`}
              showControls={false}
              tool={tool}
              text={text}
              color={color}
              penOnly={penOnly}
            />
          )}
        </div>
        {dragDirection !== null && previewPage >= 0 && previewPage < count && (
          <div
            ref={previewPaper}
            className={`music-paper music-preview-source ${resourceId ? "" : "chord-paper"}`}
            aria-hidden="true"
            style={
              resourceId
                ? { width, height: width / ratio }
                : { width: "100%", height: "100%" }
            }
          >
            {resourceId ? (
              <canvas ref={previewCanvas} style={{ objectFit: "contain" }} />
            ) : (
              <ChartContent
                layout={layout}
                pageIndex={previewPage}
                title={title}
                arrangementInfo={arrangementInfo}
              />
            )}
          </div>
        )}
        {(rendering || (resourceId && !pdf)) && !error && (
          <span className="page-loading" role="status">
            Loading music…
          </span>
        )}
      </div>
    </section>
  );
}
