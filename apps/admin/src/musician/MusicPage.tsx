import { useEffect, useRef, useState } from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { AnnotationLayer, type Tool } from "./AnnotationLayer";
import { chartIdentity, chartPages } from "./annotations";
GlobalWorkerOptions.workerSrc = workerUrl;
export function MusicPage({
  resourceId,
  chart,
  identity,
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
  chart: string;
  identity: string;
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
    [page, setPage] = useState(firstPage < 0 ? 0 : firstPage),
    [error, setError] = useState("");
  const [rendering, setRendering] = useState(false),
    [ratio, setRatio] = useState(1 / Math.SQRT2),
    [size, setSize] = useState({ width: 800, height: 1000 });
  const canvas = useRef<HTMLCanvasElement>(null),
    frame = useRef<HTMLDivElement>(null),
    swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const pages = chartPages(chart),
    count = resourceId ? (pdf?.numPages ?? 0) : pages.length;
  useEffect(() => {
    if (!resourceId) {
      setPage(
        firstPage < 0
          ? pages.length - 1
          : Math.min(firstPage, pages.length - 1),
      );
      return;
    }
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
          setPage(
            firstPage < 0
              ? doc.numPages - 1
              : Math.min(firstPage, doc.numPages - 1),
          );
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
  useEffect(() => {
    if (!frame.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!pdf || !canvas.current) return;
    let active = true;
    let cancel: () => void = () => {};
    setRendering(true);
    setError("");
    void pdf
      .getPage(page + 1)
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
        if (active) setRendering(false);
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
  }, [pdf, page, size]);
  useEffect(() => {
    if (count && page >= 0 && page < count) onPage?.(page);
  }, [page, count]);
  const turn = (direction: number) => {
    if (!count) return;
    if (page + direction < 0) previousSong();
    else if (page + direction >= count) nextSong();
    else setPage(page + direction);
  };
  const width = Math.max(100, Math.min(size.width, size.height * ratio));
  return (
    <section className="music-reader" aria-label="Music pages">
      <div className="page-turner">
        <button
          disabled={!count || (page === 0 && !hasPreviousSong)}
          onClick={() => turn(-1)}
        >
          ‹ Previous page
        </button>
        <span aria-live="polite">
          {count ? `Page ${page + 1} of ${count}` : "Loading PDF…"}
        </span>
        <button
          disabled={!count || (page === count - 1 && !hasNextSong)}
          onClick={() => turn(1)}
        >
          Next page ›
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error} <button onClick={nextSong}>Next song</button>
        </p>
      )}
      <div
        ref={frame}
        className="music-frame"
        onPointerDown={(e) => {
          if (
            tool !== "turn" ||
            !e.isPrimary ||
            (e.target as Element).closest("button, input, select, a")
          )
            return;
          swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => {
          const start = swipe.current;
          swipe.current = null;
          if (
            start?.id === e.pointerId &&
            Math.abs(e.clientX - start.x) > 60 &&
            Math.abs(e.clientY - start.y) < 70
          )
            turn(e.clientX < start.x ? 1 : -1);
        }}
        onPointerCancel={() => {
          swipe.current = null;
        }}
      >
        <div className="music-paper" style={{ width, height: width / ratio }}>
          {resourceId ? (
            <canvas ref={canvas} aria-label={`Music PDF page ${page + 1}`} />
          ) : (
            <pre style={{ fontSize: width / 49 }}>{pages[page]}</pre>
          )}
          {count > 0 && !rendering && !error && (
            <AnnotationLayer
              key={`${resourceId || identity}:${page}`}
              pageKey={`${resourceId || identity}:${page}`}
              tool={tool}
              text={text}
              color={color}
              penOnly={penOnly}
            />
          )}
        </div>
        {(rendering || (resourceId && !pdf)) && !error && (
          <span className="page-loading" role="status">
            Loading music…
          </span>
        )}
      </div>
    </section>
  );
}
