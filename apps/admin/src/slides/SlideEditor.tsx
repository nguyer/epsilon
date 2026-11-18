import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type {
  DeckItem,
  RecordState,
  SlideStyle,
  Slide,
} from "@church/slides-model";
import { SlideCanvas } from "./SlideCanvas";
import { AutoSave, type SaveStatus } from "./autosave";
import {
  initialFrame,
  frameSlides,
  recordChange,
  undoChange,
  removeSlide,
  reorderSlides,
  payload,
  type EditorFrame,
  type EditorDocument,
  type History,
} from "./editor-state";
export type SlideEditorHandle = { flush: () => Promise<boolean> };
type Props = {
  item: DeckItem;
  removed: boolean;
  connected: boolean;
  sidebar: HTMLElement | null;
  save: (
    data: unknown,
    revision: number,
    sourceHash: string,
  ) => Promise<RecordState>;
  done: () => void;
  removeItem?: () => void;
  removeDisabled?: boolean;
  discard: () => void;
  presence: (draft: string) => void;
};
export const SlideEditor = forwardRef<SlideEditorHandle, Props>(
  function SlideEditor(
    {
      item,
      removed,
      connected,
      sidebar,
      save,
      done,
      discard,
      presence,
      removeItem,
      removeDisabled,
    },
    ref,
  ) {
    const [base, setBase] = useState(() => structuredClone(item));
    const [history, setHistory] = useState<History>(() => ({
      current: initialFrame(item),
      past: [],
    }));
    const historyRef = useRef(history);
    historyRef.current = history;
    const saveRef = useRef(save);
    saveRef.current = save;
    const [status, setStatus] = useState<SaveStatus>({ state: "saved" });
    const [writer, setWriter] = useState(() => makeWriter(item));
    const [dragging, setDragging] = useState(false),
      [confirm, setConfirm] = useState<"reload" | "discard" | null>(null);
    const selectedRef = useRef<HTMLButtonElement>(null);
    const split = useRef<HTMLDivElement>(null);
    const [previewPercent, setPreviewPercent] = useState(55);
    function resizePreview(clientY: number) {
      const bounds = split.current?.getBoundingClientRect();
      if (bounds?.height)
        setPreviewPercent(
          Math.max(
            20,
            Math.min(80, ((clientY - bounds.top) / bounds.height) * 100),
          ),
        );
    }

    function makeWriter(source: DeckItem) {
      return new AutoSave<unknown>(
        source.record.revision,
        payload(source, initialFrame(source).document),
        (data, revision) => saveRef.current(data, revision, source.sourceHash),
        setStatus,
      );
    }
    const frame = history.current,
      slides = frameSlides(base, frame.document),
      selected = slides.find((s) => s.id === frame.selected) ?? slides[0];
    const sensors = useSensors(
      useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
      useSensor(KeyboardSensor, {
        coordinateGetter: sortableKeyboardCoordinates,
      }),
    );
    const mutable = base.kind !== "song";
    useImperativeHandle(ref, () => ({ flush: () => writer.flush() }), [writer]);
    useEffect(() => () => writer.dispose(), [writer]);
    useEffect(() => {
      const warn = (event: BeforeUnloadEvent) => {
        if (writer.pending) {
          event.preventDefault();
        }
      };
      window.addEventListener("beforeunload", warn);
      return () => window.removeEventListener("beforeunload", warn);
    }, [writer]);
    useEffect(() => {
      selectedRef.current?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    }, [selected?.id]);
    useEffect(() => {
      presence(JSON.stringify(payload(base, frame.document)).slice(0, 2000));
    }, [frame.document, base]);
    useEffect(() => {
      if (
        removed ||
        item.sourceHash !== base.sourceHash ||
        item.record.key !== base.record.key
      )
        writer.block(
          "The library or service item changed. Your local edits are kept. Reload the saved version before continuing.",
        );
      else if (item.record.revision > writer.revision && !writer.writing)
        writer.block(
          "Another operator saved changes to this item. Your local edits are kept.",
        );
    }, [
      item.record.revision,
      item.sourceHash,
      item.record.key,
      removed,
      status.state,
      base,
      writer,
    ]);
    const wasConnected = useRef(connected);
    useEffect(() => {
      if (connected && !wasConnected.current && status.state === "error")
        void writer.retry();
      wasConnected.current = connected;
    }, [connected, status.state, writer]);
    function commit(next: EditorFrame) {
      const updated = recordChange(historyRef.current, next);
      historyRef.current = updated;
      setHistory(updated);
      writer.change(payload(base, next.document));
    }
    function select(id: string) {
      const updated = {
        ...historyRef.current,
        current: { ...historyRef.current.current, selected: id },
      };
      historyRef.current = updated;
      setHistory(updated);
    }
    function undo() {
      const updated = undoChange(historyRef.current);
      historyRef.current = updated;
      setHistory(updated);
      writer.change(payload(base, updated.current.document));
    }
    function remove(id: string) {
      commit(removeSlide(base, historyRef.current.current, id));
    }
    function style(next: SlideStyle) {
      const current = historyRef.current.current;
      const nextSlides = frameSlides(base, {
        ...current.document,
        style: next,
      });
      commit({
        document: { ...current.document, style: next },
        selected: nextSlides.some((s) => s.id === current.selected)
          ? current.selected
          : (nextSlides[0]?.id ?? null),
      });
    }
    function add() {
      if (!mutable || frame.document.slides.length >= 50) return;
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      const current = historyRef.current.current;
      commit({
        document: {
          ...current.document,
          slides: [...current.document.slides, { id, text: "" }],
        },
        selected: id,
      });
    }
    function reset() {
      if (writer.writing || removed) return;
      writer.dispose();
      const current = structuredClone(item);
      setBase(current);
      setHistory({ current: initialFrame(current), past: [] });
      setWriter(makeWriter(current));
      setStatus({ state: "saved" });
      setConfirm(null);
    }
    useEffect(() => {
      function keydown(event: KeyboardEvent) {
        const target =
          event.target instanceof HTMLElement ? event.target : null;
        const typing =
          !!target?.closest("input,textarea,select,[role=textbox]") ||
          !!target?.isContentEditable;
        if (
          event.defaultPrevented ||
          event.repeat ||
          dragging ||
          target?.closest("[data-slide-drag]")
        )
          return;
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "z" &&
          !typing
        ) {
          event.preventDefault();
          undo();
          return;
        }
        if (
          typing ||
          event.ctrlKey ||
          event.metaKey ||
          event.altKey ||
          event.shiftKey
        )
          return;
        if (event.key === "Delete" && mutable && selected) {
          event.preventDefault();
          remove(selected.id);
        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          const index = slides.findIndex((s) => s.id === selected?.id),
            next = slides[index + (event.key === "ArrowRight" ? 1 : -1)];
          if (next) select(next.id);
        }
      }
      window.addEventListener("keydown", keydown);
      return () => window.removeEventListener("keydown", keydown);
    }, [dragging, mutable, selected, slides, writer]);
    const format = (
      <section className="editor-format" aria-label="Slide formatting">
        <h2>Formatting</h2>
        <p className="muted">Applies to this item's slides</p>
        {base.kind === "song" && (
          <label>
            Lines per slide
            <select
              value={frame.document.style.linesPerSlide}
              onChange={(e) =>
                style({
                  ...frame.document.style,
                  linesPerSlide: Number(e.target.value),
                })
              }
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          Text size · {frame.document.style.fontSize}
          <input
            type="range"
            min={24}
            max={100}
            step={1}
            value={frame.document.style.fontSize}
            onChange={(e) =>
              style({
                ...frame.document.style,
                fontSize: Number(e.target.value),
              })
            }
          />
        </label>
        <label>
          Alignment
          <select
            value={frame.document.style.align}
            onChange={(e) =>
              style({
                ...frame.document.style,
                align: e.target.value as "left" | "center",
              })
            }
          >
            <option value="center">Center</option>
            <option value="left">Left</option>
          </select>
        </label>
        {(["foreground", "background"] as const).map((field) => (
          <label key={field}>
            {field === "foreground" ? "Text color" : "Background"}
            <input
              type="color"
              value={frame.document.style[field]}
              onChange={(e) =>
                style({ ...frame.document.style, [field]: e.target.value })
              }
            />
          </label>
        ))}
        {base.kind === "song" && (
          <details>
            <summary>Slide breaks</summary>
            <p>Lyrics and order come from ChordPro.</p>
            <div className="lyric-breaks">
              {base.lines.map((line) => (
                <label key={line.index}>
                  <input
                    type="checkbox"
                    disabled={line.index === 0 || line.boundary}
                    checked={
                      line.index === 0 ||
                      line.boundary ||
                      frame.document.style.breaks.includes(line.index)
                    }
                    onChange={(e) =>
                      style({
                        ...frame.document.style,
                        breaks: e.target.checked
                          ? [...frame.document.style.breaks, line.index]
                          : frame.document.style.breaks.filter(
                              (n) => n !== line.index,
                            ),
                      })
                    }
                  />
                  <span>
                    <small>{line.section}</small>
                    {line.text}
                  </span>
                </label>
              ))}
            </div>
          </details>
        )}
      </section>
    );
    return (
      <section className="visual-slide-editor" aria-label="Slide editor">
        <div className="editor-toolbar">
          <h2>{base.title}</h2>
          <span role="status" className={`autosave-status ${status.state}`}>
            {status.state === "saved"
              ? "Saved"
              : status.state === "pending"
                ? "Changes pending"
                : status.state === "saving"
                  ? "Saving…"
                  : status.state === "conflict"
                    ? "Save conflict"
                    : "Not saved"}
          </span>
          {removeItem && (
            <button
              className="secondary delete-service-item"
              disabled={removeDisabled}
              onClick={removeItem}
            >
              Delete item
            </button>
          )}
          <button
            className="secondary"
            disabled={!history.past.length}
            onClick={undo}
          >
            Undo
          </button>
          <button onClick={done}>Done editing</button>
        </div>
        {(status.state === "error" || status.state === "conflict") && (
          <div className="editor-save-error" role="alert">
            <p>{status.message} Your local draft is still in this editor.</p>
            <div className="slides-controls">
              {status.state === "error" && (
                <button
                  disabled={!connected}
                  onClick={() => void writer.retry()}
                >
                  Retry saving
                </button>
              )}
              <button
                disabled={writer.writing || removed}
                onClick={() => setConfirm("reload")}
              >
                Reload saved version
              </button>
              <button
                onClick={() => {
                  const blob = new Blob(
                      [JSON.stringify(payload(base, frame.document), null, 2)],
                      { type: "application/json" },
                    ),
                    url = URL.createObjectURL(blob),
                    link = document.createElement("a");
                  link.href = url;
                  link.download = "slide-draft.json";
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                Export local draft
              </button>
              <button onClick={() => setConfirm("discard")}>
                Discard unsaved edits
              </button>
            </div>
            {confirm && (
              <div>
                <p>
                  {confirm === "reload"
                    ? "Replace your local draft with the latest saved version?"
                    : "Leave edit mode and discard only the edits that have not saved?"}
                </p>
                <button
                  onClick={() => (confirm === "reload" ? reset() : discard())}
                >
                  Confirm {confirm}
                </button>
                <button className="secondary" onClick={() => setConfirm(null)}>
                  Keep editing
                </button>
              </div>
            )}
          </div>
        )}
        <div
          className="editor-split"
          ref={split}
          style={{
            gridTemplateRows: `minmax(0, ${previewPercent}fr) 14px minmax(0, ${100 - previewPercent}fr)`,
          }}
        >
          <div className="editor-preview">
            <h3>
              {selected
                ? `Slide ${slides.findIndex((s) => s.id === selected.id) + 1}`
                : "No slide selected"}
              {!mutable && " · ChordPro lyrics"}
            </h3>
            {selected ? (
              <SlideCanvas
                text={selected.text}
                style={frame.document.style}
                label="Editing slide preview"
                editable={mutable}
                onChange={(text) => {
                  const current = historyRef.current.current;
                  commit({
                    ...current,
                    document: {
                      ...current.document,
                      slides: current.document.slides.map((s) =>
                        s.id === selected.id ? { ...s, text } : s,
                      ),
                    },
                  });
                }}
              />
            ) : (
              <div className="empty-slide-preview">
                {mutable
                  ? "Use + below to add a slide."
                  : "No lyrics found in this ChordPro chart."}
              </div>
            )}
          </div>
          <div
            className="editor-split-handle"
            role="separator"
            aria-label="Resize preview and slides"
            aria-orientation="horizontal"
            aria-valuemin={20}
            aria-valuemax={80}
            aria-valuenow={Math.round(previewPercent)}
            tabIndex={0}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                resizePreview(e.clientY);
            }}
            onPointerUp={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                e.currentTarget.releasePointerCapture(e.pointerId);
            }}
            onPointerCancel={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId))
                e.currentTarget.releasePointerCapture(e.pointerId);
            }}
            onKeyDown={(e) => {
              if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
                return;
              e.preventDefault();
              setPreviewPercent((current) =>
                e.key === "Home"
                  ? 20
                  : e.key === "End"
                    ? 80
                    : Math.max(
                        20,
                        Math.min(80, current + (e.key === "ArrowUp" ? -5 : 5)),
                      ),
              );
            }}
          >
            <span />
          </div>
          <div className="editor-slide-list" role="region" aria-label="Slides">
            {sidebar && createPortal(format, sidebar)}
            {mutable ? (
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={(event) => {
                  setDragging(true);
                  select(String(event.active.id));
                }}
                onDragCancel={() => setDragging(false)}
                onDragEnd={(event) => {
                  setDragging(false);
                  if (event.over)
                    commit(
                      reorderSlides(
                        base,
                        historyRef.current.current,
                        String(event.active.id),
                        String(event.over.id),
                      ),
                    );
                }}
              >
                <SortableContext
                  items={slides.map((s) => s.id)}
                  strategy={rectSortingStrategy}
                >
                  <div className="slide-grid edit-slide-grid">
                    {slides.map((slide, n) => (
                      <SortableSlide
                        key={slide.id}
                        slide={slide}
                        number={n + 1}
                        style={frame.document.style}
                        selected={selected?.id === slide.id}
                        select={() => select(slide.id)}
                        remove={() => remove(slide.id)}
                        selectedRef={selectedRef}
                      />
                    ))}
                    <button
                      className="add-slide-circle"
                      aria-label="Add slide"
                      title="Add slide"
                      disabled={slides.length >= 50}
                      onClick={add}
                    >
                      <svg
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                        focusable="false"
                      >
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                    </button>
                  </div>
                </SortableContext>
              </DndContext>
            ) : (
              <div className="slide-grid edit-slide-grid">
                {slides.map((slide, n) => (
                  <button
                    key={slide.id}
                    ref={selected?.id === slide.id ? selectedRef : undefined}
                    className={
                      selected?.id === slide.id
                        ? "slide-tile selected"
                        : "slide-tile"
                    }
                    aria-pressed={selected?.id === slide.id}
                    onClick={() => select(slide.id)}
                  >
                    <SlideCanvas
                      text={slide.text}
                      style={frame.document.style}
                      label={`Song slide ${n + 1}`}
                    />
                    <span>
                      {n + 1} · {slide.section}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    );
  },
);
function SortableSlide({
  slide,
  number,
  style,
  selected,
  select,
  remove,
  selectedRef,
}: {
  slide: Slide;
  number: number;
  style: SlideStyle;
  selected: boolean;
  select: () => void;
  remove: () => void;
  selectedRef: RefObject<HTMLButtonElement | null>;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: slide.id });
  return (
    <div
      ref={setNodeRef}
      className={`editor-slide-card ${isDragging ? "dragging" : ""}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        ref={selected ? selectedRef : undefined}
        className={selected ? "slide-tile selected" : "slide-tile"}
        aria-label={`Select slide ${number}`}
        aria-pressed={selected}
        onClick={select}
      >
        <SlideCanvas
          text={slide.text}
          style={style}
          label={`Slide ${number}`}
        />
        <span>
          {number}
          {slide.section ? ` · ${slide.section}` : ""}
        </span>
      </button>
      <button
        ref={setActivatorNodeRef}
        className="slide-drag-handle"
        data-slide-drag
        aria-label={`Move slide ${number}`}
        title="Drag to reorder; Space and arrow keys also work"
        onFocus={select}
        {...attributes}
        {...listeners}
      >
        ⠿
      </button>
      <button
        className="remove-slide-x"
        aria-label={`Remove slide ${number}`}
        title="Remove slide"
        onClick={remove}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="m6 6 12 12M18 6 6 18" />
        </svg>
      </button>
    </div>
  );
}
