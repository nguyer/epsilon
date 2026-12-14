import { t as tr } from "../i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { openPdf } from "../pdf-document";
import { AnnotationLayer, type AnnotationOptions } from "./AnnotationLayer";
import { ChartContent } from "./ChartContent";
import { ChartNoteDocument } from "./chart-note-store";
import type { CachedPdf, SavedService } from "../offline/store";
import { chartIdentity } from "./annotations";
import { useChartAction } from "./ChartControls";
import {
  readerSheets,
  sheetIndex,
  snappedSheet,
  mouseSheet,
  type ReaderSheet,
  type ReaderSong,
  type ReaderSelection,
} from "./reader-pages";
import type { ReaderMotion } from "./reader-motion";

function Sheet({
  sheet,
  noteDocument,
  pdf,
  width,
  height,
  annotations,
  annotationActions,
}: {
  sheet: ReaderSheet;
  noteDocument?: ChartNoteDocument;
  pdf?: PDFDocumentProxy;
  width: number;
  height: number;
  annotations: AnnotationOptions;
  annotationActions?: HTMLDivElement | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState(1 / Math.SQRT2),
    [ready, setReady] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!pdf || !canvas.current || !width || !height) return;
    let active = true,
      cancel = () => {};
    setReady(false);
    setError("");
    void pdf
      .getPage(sheet.page + 1)
      .then((page) => {
        if (!active || !canvas.current) return;
        const base = page.getViewport({ scale: 1 });
        setRatio(base.width / base.height);
        const scale =
          Math.min(width / base.width, height / base.height) *
          Math.min(devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        canvas.current.width = viewport.width;
        canvas.current.height = viewport.height;
        const task = page.render({ canvas: canvas.current, viewport });
        cancel = () => task.cancel();
        return task.promise;
      })
      .then(() => {
        if (active) setReady(true);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
      cancel();
    };
  }, [pdf, sheet.page, width, height]);
  const pdfWidth = Math.min(width, height * ratio);
  const pageKey = `${sheet.song.resourceId || `${sheet.song.identity}:${sheet.layout?.signature}`}:${sheet.page}`;
  return (
    <div
      className={`music-paper ${sheet.song.resourceId ? "" : "chord-paper"}`}
      style={
        sheet.song.resourceId
          ? { width: pdfWidth, height: pdfWidth / ratio }
          : { width: "100%", height: "100%" }
      }
    >
      {sheet.song.resourceId ? (
        <canvas
          ref={canvas}
          aria-label={tr("Music PDF page {v0}", { v0: sheet.page + 1 })}
        />
      ) : (
        sheet.layout && (
          <ChartContent
            layout={sheet.layout}
            pageIndex={sheet.page}
            title={sheet.song.title}
            arrangementInfo={sheet.song.arrangementInfo}
            albumArt={sheet.song.albumArt}
          />
        )
      )}
      {noteDocument && sheet.ready && (!sheet.song.resourceId || ready) && (
        <AnnotationLayer
          key={sheet.song.identity + ":" + (sheet.song.resourceId ?? "chart")}
          noteDocument={noteDocument}
          legacyKey={pageKey}
          page={sheet.page}
          layout={sheet.layout}
          width={width}
          height={height}
          {...annotations}
          actionsHost={annotationActions}
        />
      )}
      {(!sheet.ready || (sheet.song.resourceId && !ready)) && !error && (
        <span className="page-loading" role="status">
          {tr("Loading music…")}
        </span>
      )}
      {error && (
        <p className="error" role="alert">
          {tr("Cannot render this page:")} {error}
        </p>
      )}
    </div>
  );
}

/** One native scrolling surface spans every page and song in the service. */
export function MusicPage({
  userId,
  offlineSnapshot,
  songs,
  selection,
  motion,
  onSelect,
  annotations,
  annotationActions,
}: {
  userId: string;
  offlineSnapshot?: SavedService | null;
  songs: ReaderSong[];
  selection: ReaderSelection;
  motion: ReaderMotion;
  onSelect: (itemId: string, page: number, resourceId: string | null) => void;
  annotations: AnnotationOptions;
  annotationActions?: HTMLDivElement | null;
}) {
  const documents = useMemo(
    () => new Map<string, ChartNoteDocument>(),
    [userId],
  );
  const wasOffline = useRef(!!offlineSnapshot);
  useEffect(() => {
    if (wasOffline.current && !offlineSnapshot)
      for (const notes of documents.values()) notes.refresh();
    wasOffline.current = !!offlineSnapshot;
  }, [documents, offlineSnapshot]);
  function annotationDocument(song: ReaderSong) {
    if (!song.arrangementId) return;
    const key = song.resourceId
      ? "pdf:" + song.resourceId
      : "chart:" + chartIdentity(song.chart);
    const id = song.arrangementId + ":" + key;
    let notes = documents.get(id);
    if (!notes) {
      const cached = offlineSnapshot?.annotations?.[id];
      notes = new ChartNoteDocument(
        userId,
        song.arrangementId,
        key,
        cached && offlineSnapshot
          ? {
              records: cached,
              savedAt:
                offlineSnapshot.annotationsCapturedAt ??
                Date.parse(offlineSnapshot.savedAt),
            }
          : undefined,
      );
      documents.set(id, notes);
    }
    return notes;
  }
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [pdfs, setPdfs] = useState(new Map<string, PDFDocumentProxy>());
  const [pdfErrors, setPdfErrors] = useState(new Map<string, string>());
  const pdfTasks = useRef(new Map<string, ReturnType<typeof openPdf>>());
  const pdfPending = useRef(new Map<string, number>());
  const pdfSources = useRef(new Map<string, CachedPdf | undefined>());
  const pdfEpoch = useRef(0);
  const alive = useRef(true);
  const counts = useMemo(
    () => new Map([...pdfs].map(([id, pdf]) => [id, pdf.numPages])),
    [pdfs],
  );
  const built = useMemo(
    () => readerSheets(songs, size.width, size.height, counts),
    [songs, size, counts],
  );
  const [sheets, setSheets] = useState(built),
    [center, setCenter] = useState(0),
    [settled, setSettled] = useState(0),
    [idleEpoch, setIdleEpoch] = useState(0);
  const mouseDrag = useRef<{
    x: number;
    left: number;
    at: number;
    lastX: number;
    velocity: number;
  } | null>(null);
  const touch = useRef(false),
    mouse = useRef(false),
    frame = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anchor = useRef<ReaderSelection>(selection),
    pendingSelection = useRef<ReaderSelection | null>(selection),
    lastSelection = useRef(selection);
  const select = useRef(onSelect);
  select.current = onSelect;
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;
  const widthRef = useRef(size.width);
  widthRef.current = size.width;
  const settleRef = useRef<() => void>(() => {});
  useEffect(() => {
    for (const song of songs) {
      const id = song.resourceId;
      if (!id || pdfPending.current.has(id)) continue;
      const saved = song.pdfs?.[id];
      const previousSource = pdfSources.current;
      if (
        previousSource.has(id) &&
        (!pdfErrors.has(id) || previousSource.get(id) === saved)
      )
        continue;
      const previousTask = pdfTasks.current.get(id);
      if (previousTask) {
        pdfTasks.current.delete(id);
        void previousTask.destroy().catch(() => {});
      }
      previousSource.set(id, saved);
      const epoch = pdfEpoch.current;
      pdfPending.current.set(id, epoch);
      void (async () => {
        // PDF.js transfers its input to the worker. Keep the saved copy intact.
        const source = saved
          ? new Uint8Array(
              saved instanceof ArrayBuffer
                ? saved.slice(0)
                : await saved.arrayBuffer(),
            )
          : `/api/resources/${id}`;
        if (epoch !== pdfEpoch.current || !alive.current) return;
        const task = openPdf(source);
        pdfTasks.current.set(id, task);
        const pdf = await task.promise;
        if (
          epoch === pdfEpoch.current &&
          alive.current &&
          pdfTasks.current.get(id) === task
        ) {
          setPdfs((old) => new Map(old).set(id, pdf));
          setPdfErrors((old) => {
            if (!old.has(id)) return old;
            const next = new Map(old);
            next.delete(id);
            return next;
          });
        }
      })()
        .catch((error) => {
          if (epoch === pdfEpoch.current && alive.current)
            setPdfErrors((old) => new Map(old).set(id, error.message));
        })
        .finally(() => {
          if (pdfPending.current.get(id) === epoch)
            pdfPending.current.delete(id);
        });
    }
  }, [songs, pdfErrors]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      pdfEpoch.current++;
      pdfPending.current.clear();
      pdfSources.current.clear();
      for (const task of pdfTasks.current.values()) void task.destroy();
      pdfTasks.current.clear();
      if (timer.current) clearTimeout(timer.current);
      cancelAnimationFrame(frame.current);
      motion.cancel();
    };
  }, [motion]);
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => {
      const { width, height } = node.getBoundingClientRect();
      if (width && height)
        setSize((old) =>
          old.width === width && old.height === height
            ? old
            : { width, height },
        );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  // Metadata and PDF counts may finish during a swipe. Apply them only after
  // settling, preserving the logical page as preceding page counts change.
  useLayoutEffect(() => {
    if (!motion.running) setSheets(built);
  }, [built, idleEpoch, motion]);
  useLayoutEffect(() => {
    if (lastSelection.current !== selection) {
      pendingSelection.current = selection;
      lastSelection.current = selection;
      touch.current = false;
      mouse.current = false;
      motion.cancel();
      setIdleEpoch((old) => old + 1);
    }
    const node = viewport.current;
    if (!node || !size.width || !sheets.length) return;
    const target = pendingSelection.current ?? anchor.current;
    const index = sheetIndex(sheets, target),
      sheet = sheets[index];
    node.scrollTo({ left: index * size.width, behavior: "instant" });
    setCenter(index);
    setSettled(index);
    if (sheet.ready) {
      anchor.current = { itemId: sheet.song.itemId, page: sheet.page };
      pendingSelection.current = null;
      select.current(sheet.song.itemId, sheet.page, sheet.song.resourceId);
    }
  }, [sheets, selection, size.width, size.height, motion]);
  function scheduleSettle() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => settleRef.current(), 140);
  }
  settleRef.current = () => {
    const node = viewport.current;
    if (!node || annotations.enabled || touch.current || mouse.current) return;
    const index = snappedSheet(
      node.scrollLeft,
      widthRef.current,
      sheetsRef.current.length,
    );
    if (index === null) return;
    const sheet = sheetsRef.current[index];
    anchor.current = { itemId: sheet.song.itemId, page: sheet.page };
    pendingSelection.current = null;
    setCenter(index);
    setSettled(index);
    commandedPage.current = null;
    // Notify selection before releasing audio waiters so intermediate songs
    // crossed by a fling never start preparing their players.
    if (sheet.ready)
      select.current(sheet.song.itemId, sheet.page, sheet.song.resourceId);
    motion.setMoving(false);
    setIdleEpoch((old) => old + 1);
  };
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const end = () => settleRef.current();
    node.addEventListener("scrollend", end);
    return () => node.removeEventListener("scrollend", end);
  }, []);
  const commandedPage = useRef<number | null>(null);
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node || !annotations.enabled) return;
    if (timer.current) clearTimeout(timer.current);
    touch.current = false;
    mouse.current = false;
    mouseDrag.current = null;
    commandedPage.current = null;
    pendingSelection.current = null;
    node.classList.remove("mouse-dragging");
    motion.cancel();
    const index = sheetIndex(sheetsRef.current, anchor.current);
    node.scrollTo({ left: index * widthRef.current, behavior: "instant" });
    setCenter(index);
    setSettled(index);
    setIdleEpoch((old) => old + 1);
  }, [annotations.enabled, motion]);
  useEffect(() => {
    commandedPage.current = null;
  }, [selection.itemId, selection.page]);
  function turnPage(direction: number) {
    if (annotations.enabled) return;
    const node = viewport.current;
    if (!node) return;
    pendingSelection.current = null;
    motion.setMoving(true);
    const index =
      commandedPage.current ??
      Math.round(node.scrollLeft / Math.max(1, widthRef.current));
    const target = Math.max(
      0,
      Math.min(sheetsRef.current.length - 1, index + direction),
    );
    commandedPage.current = target;
    node.scrollTo({
      left: target * widthRef.current,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    scheduleSettle();
  }
  useChartAction("next-page", () => turnPage(1));
  useChartAction("previous-page", () => turnPage(-1));
  return (
    <section className="music-reader" aria-label={tr("Music pages")}>
      <div
        ref={viewport}
        className="chart-scrollport"
        data-annotating={annotations.enabled}
        tabIndex={annotations.enabled ? -1 : 0}
        aria-label={tr("Swipe through service music")}
        onTouchStart={(event) => {
          if (
            annotations.enabled ||
            !event.currentTarget.contains(event.target as Node)
          )
            return;
          touch.current = true;
          pendingSelection.current = null;
          motion.setMoving(true);
        }}
        onTouchEnd={(event) => {
          if (
            annotations.enabled ||
            !event.currentTarget.contains(event.target as Node)
          )
            return;
          touch.current = event.touches.length > 0;
          scheduleSettle();
        }}
        onTouchCancel={(event) => {
          if (
            annotations.enabled ||
            !event.currentTarget.contains(event.target as Node)
          )
            return;
          touch.current = false;
          scheduleSettle();
        }}
        onPointerDown={(event) => {
          if (
            !event.currentTarget.contains(event.target as Node) ||
            event.pointerType !== "mouse" ||
            event.button !== 0 ||
            annotations.enabled
          )
            return;
          mouse.current = true;
          motion.setMoving(true);
          pendingSelection.current = null;
          mouseDrag.current = {
            x: event.clientX,
            left: event.currentTarget.scrollLeft,
            at: performance.now(),
            lastX: event.clientX,
            velocity: 0,
          };
          event.currentTarget.classList.add("mouse-dragging");
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = mouseDrag.current;
          if (!drag || event.pointerType !== "mouse") return;
          const now = performance.now(),
            elapsed = now - drag.at;
          if (elapsed) drag.velocity = (event.clientX - drag.lastX) / elapsed;
          drag.at = now;
          drag.lastX = event.clientX;
          event.currentTarget.scrollLeft = drag.left - (event.clientX - drag.x);
        }}
        onPointerUp={(event) => {
          if (
            annotations.enabled ||
            !event.currentTarget.contains(event.target as Node)
          )
            return;
          const drag = mouseDrag.current;
          mouse.current = false;
          mouseDrag.current = null;
          if (drag) {
            const node = event.currentTarget;
            const velocity =
              performance.now() - drag.at < 100 ? drag.velocity : 0;
            const index = mouseSheet(
              node.scrollLeft,
              drag.left,
              velocity,
              widthRef.current,
              sheetsRef.current.length,
            );
            node.classList.remove("mouse-dragging");
            if (node.hasPointerCapture(event.pointerId))
              node.releasePointerCapture(event.pointerId);
            node.scrollTo({
              left: index * widthRef.current,
              behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
                ? "instant"
                : "smooth",
            });
          }
          scheduleSettle();
        }}
        onPointerCancel={(event) => {
          if (
            annotations.enabled ||
            !event.currentTarget.contains(event.target as Node)
          )
            return;
          mouse.current = false;
          mouseDrag.current = null;
          event.currentTarget.classList.remove("mouse-dragging");
          scheduleSettle();
        }}
        onScroll={() => {
          if (annotations.enabled) return;
          motion.setMoving(true);
          scheduleSettle();
          if (!frame.current)
            frame.current = requestAnimationFrame(() => {
              frame.current = 0;
              const node = viewport.current;
              if (node)
                setCenter(
                  Math.max(
                    0,
                    Math.min(
                      sheetsRef.current.length - 1,
                      Math.round(
                        node.scrollLeft / Math.max(1, widthRef.current),
                      ),
                    ),
                  ),
                );
            });
        }}
      >
        <div className="chart-page-strip">
          {sheets.map((sheet, index) => (
            <div
              key={sheet.key}
              className="chart-page-slot"
              data-page-key={sheet.key}
              aria-hidden={index !== settled}
            >
              {Math.abs(index - center) <= 2 &&
                (sheet.song.resourceId &&
                pdfErrors.has(sheet.song.resourceId) ? (
                  <p className="error" role="alert">
                    {tr("Cannot open this PDF:")}{" "}
                    {pdfErrors.get(sheet.song.resourceId)}
                  </p>
                ) : (
                  <Sheet
                    sheet={sheet}
                    noteDocument={annotationDocument(sheet.song)}
                    pdf={
                      sheet.song.resourceId
                        ? pdfs.get(sheet.song.resourceId)
                        : undefined
                    }
                    width={size.width}
                    height={size.height}
                    annotations={
                      index === settled
                        ? annotations
                        : { ...annotations, enabled: false }
                    }
                    annotationActions={
                      index === settled ? annotationActions : null
                    }
                  />
                ))}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
