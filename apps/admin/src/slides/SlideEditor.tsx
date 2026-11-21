import { itemThemeId, itemThemeBinding } from "./theme-catalog";
import { markThemeControls } from "./theme-controls";
import {
  themeChanges,
  resolveThemeStyle,
  type ThemeCatalog,
  type ThemeOverrides,
  type ThemeAppearance,
} from "@church/slides-model";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import { NumericSlider } from "./NumericSlider";
import { fontWeights, resolvedFontWeight } from "@church/slides-model";
import { SlidesIcon } from "./SlidesIcon";
import { MediaPicker } from "./MediaPicker";
import { slideFonts, type MediaReference } from "@church/slides-model";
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
  themeMode?: boolean;
  themeCatalog?: ThemeCatalog;
  manageThemes?: () => void;
  mediaToken: string;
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
  toolbarActions?: ReactNode;
  removeItem?: () => void;
  removeDisabled?: boolean;
  discard: () => void;
  presence: (draft: string) => void;
};
export const SlideEditor = forwardRef<SlideEditorHandle, Props>(
  function SlideEditor(
    {
      item,
      mediaToken,
      themeMode = false,
      themeCatalog,
      manageThemes,
      removed,
      connected,
      sidebar,
      save,
      done,
      discard,
      presence,
      toolbarActions,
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
    const [mediaPicker, setMediaPicker] = useState<
      "slide" | "background" | null
    >(null);
    const [addMenu, setAddMenu] = useState(false);
    const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
    const addMenuRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (!addMenu) return;
      const close = (e: PointerEvent) => {
        if (
          !addMenuRef.current?.contains(e.target as Node) &&
          !(e.target as HTMLElement).closest(".add-slide-circle")
        )
          setAddMenu(false);
      };
      document.addEventListener("pointerdown", close);
      return () => document.removeEventListener("pointerdown", close);
    }, [addMenu]);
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
    const mutable = base.kind !== "song" && !themeMode;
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
          "The library, service item or shared theme changed. Your local edits are kept. Reload the saved version before continuing.",
        );
      else if (item.record.revision > writer.revision && !writer.writing)
        writer.block(
          "Another operator saved changes to this item. Your local edits are kept.",
        );
    }, [
      item.record.revision,
      item.sourceHash,
      item.themeStamp,
      item.record.key,
      removed,
      status.state,
      base,
      writer,
    ]);
    const seenTheme = useRef({
      stamp: item.themeStamp,
      binding: JSON.stringify(item.theme),
    });
    useEffect(() => {
      const next = {
        stamp: item.themeStamp,
        binding: JSON.stringify(item.theme),
      };
      if (
        next.stamp !== seenTheme.current.stamp &&
        next.binding === seenTheme.current.binding
      )
        writer.block(
          "The shared theme changed. Your draft is kept. Reload the saved version to review the new theme.",
        );
      seenTheme.current = next;
    }, [item.themeStamp, item.theme, writer]);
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
        document: {
          ...current.document,
          style: next,
          ...(current.document.theme
            ? {
                theme: {
                  ...current.document.theme,
                  overrides: {
                    ...current.document.theme.overrides,
                    ...themeChanges(current.document.style, next),
                  },
                },
              }
            : {}),
        },
        selected: nextSlides.some((s) => s.id === current.selected)
          ? current.selected
          : (nextSlides[0]?.id ?? null),
      });
    }
    function applyTheme(id: string) {
      const current = historyRef.current.current;
      if (id === "custom") {
        const { theme, ...document } = current.document;
        commit({ ...current, document });
        return;
      }
      const binding = itemThemeBinding(id, item.serviceDefaultThemeId);
      const chosen = themeCatalog?.themes.find(
        (theme) =>
          theme.id ===
          itemThemeId(binding, themeCatalog, item.serviceDefaultThemeId),
      );
      if (!chosen) return;
      commit({
        ...current,
        document: {
          ...current.document,
          theme: binding,
          style: resolveThemeStyle(
            current.document.style,
            binding,
            chosen.style,
          ),
        },
      });
    }
    function resetThemeOverride(key?: string) {
      const current = historyRef.current.current,
        binding = current.document.theme;
      if (!binding) return;
      const chosen = themeCatalog?.themes.find(
        (theme) =>
          theme.id ===
          itemThemeId(binding, themeCatalog, item.serviceDefaultThemeId),
      );
      if (!chosen) return;
      const overrides = { ...binding.overrides } as Record<string, unknown>;
      if (key) {
        delete overrides[key];
        if (key === "bold" || key === "fontWeight") {
          delete overrides.bold;
          delete overrides.fontWeight;
        }
      } else for (const name of Object.keys(overrides)) delete overrides[name];
      const next = { ...binding, overrides: overrides as ThemeOverrides };
      commit({
        ...current,
        document: {
          ...current.document,
          theme: next,
          style: resolveThemeStyle(current.document.style, next, chosen.style),
        },
      });
    }
    function add(media?: MediaReference) {
      setAddMenu(false);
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
          slides: [
            ...current.document.slides,
            { id, text: "", ...(media ? { media } : {}) },
          ],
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
          !!target?.closest("dialog,input,textarea,select,[role=textbox]") ||
          !!target?.isContentEditable;
        if (
          mediaPicker ||
          addMenu ||
          event.defaultPrevented ||
          event.repeat ||
          dragging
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
    }, [dragging, mutable, selected, slides, writer, mediaPicker, addMenu]);
    const format = (
      <section className="editor-format" aria-label="Slide formatting">
        <h2>Formatting</h2>
        <p className="muted">
          {themeMode
            ? "Used by items linked to this theme"
            : "Applies to this item's slides"}
        </p>
        {!themeMode && themeCatalog && (
          <div className="theme-selection">
            <label>
              Theme
              <select
                value={itemThemeId(
                  frame.document.theme,
                  themeCatalog,
                  item.serviceDefaultThemeId,
                )}
                onChange={(e) => applyTheme(e.target.value)}
              >
                <option value="custom">Custom formatting</option>
                {themeCatalog.themes.map((theme) => (
                  <option key={theme.id} value={theme.id}>
                    {theme.name}
                  </option>
                ))}
              </select>
            </label>
            {manageThemes && (
              <button onClick={manageThemes}>Manage themes</button>
            )}
            {frame.document.theme && (
              <p className="muted">
                Inheriting theme settings
                {Object.keys(frame.document.theme.overrides).length
                  ? ` · ${Object.keys(frame.document.theme.overrides).length} overrides`
                  : ""}
              </p>
            )}
            {frame.document.theme &&
              Object.keys(frame.document.theme.overrides).length > 0 && (
                <details className="theme-overrides">
                  <summary>Item overrides</summary>
                  {Object.keys(frame.document.theme.overrides).map((key) => (
                    <div className="theme-override" key={key}>
                      <span>
                        {key
                          .replace(/([A-Z])/g, " $1")
                          .replace(/^./, (letter) => letter.toUpperCase())}
                      </span>
                      <button
                        onClick={() => resetThemeOverride(key)}
                        aria-label={`Reset ${key} to theme`}
                      >
                        Reset to theme
                      </button>
                    </div>
                  ))}
                  <button onClick={() => resetThemeOverride()}>
                    Reset all overrides
                  </button>
                </details>
              )}
          </div>
        )}
        <details className="format-section" open>
          <summary>Typography</summary>
          <div className="format-section-body">
            <label>
              Font
              <select
                value={frame.document.style.font}
                onChange={(e) =>
                  style({
                    ...frame.document.style,
                    font: e.target.value as SlideStyle["font"],
                    fontWeight: e.target.value === "barlow" ? 500 : 400,
                    bold: false,
                  })
                }
              >
                {Object.entries(slideFonts).map(([key, font]) => (
                  <option key={key} value={key}>
                    {font.label}
                  </option>
                ))}
              </select>
            </label>
            {frame.document.style.font === "barlow" && (
              <label>
                Font weight
                <select
                  value={resolvedFontWeight(frame.document.style)}
                  onChange={(e) =>
                    style({
                      ...frame.document.style,
                      fontWeight: Number(e.target.value),
                      bold: Number(e.target.value) >= 700,
                    })
                  }
                >
                  {fontWeights.map((weight) => (
                    <option key={weight.value} value={weight.value}>
                      {weight.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div
              className="text-style-toggles"
              role="group"
              aria-label="Text style"
            >
              {(
                [
                  { key: "bold", label: "Bold", icon: "bold" },
                  { key: "italic", label: "Italic", icon: "italic" },
                  { key: "allCaps", label: "All caps", icon: "capitalA" },
                ] as const
              ).map((toggle) => (
                <button
                  type="button"
                  key={toggle.key}
                  aria-label={toggle.label}
                  title={toggle.label}
                  aria-pressed={
                    toggle.key === "bold"
                      ? resolvedFontWeight(frame.document.style) >= 700
                      : frame.document.style[toggle.key]
                  }
                  onClick={() =>
                    style({
                      ...frame.document.style,
                      ...(toggle.key === "bold"
                        ? {
                            bold:
                              resolvedFontWeight(frame.document.style) < 700,
                            fontWeight:
                              resolvedFontWeight(frame.document.style) >= 700
                                ? frame.document.style.font === "barlow"
                                  ? 500
                                  : 400
                                : 700,
                          }
                        : { [toggle.key]: !frame.document.style[toggle.key] }),
                    })
                  }
                >
                  <SlidesIcon name={toggle.icon} />
                </button>
              ))}
            </div>
            <NumericSlider
              label="Text size"
              value={frame.document.style.fontSize}
              min={24}
              max={100}
              change={(value) =>
                style({ ...frame.document.style, fontSize: value })
              }
            />
            <NumericSlider
              label="Line height"
              unit="%"
              value={Math.round(frame.document.style.lineHeight * 100)}
              min={80}
              max={250}
              change={(value) =>
                style({ ...frame.document.style, lineHeight: value / 100 })
              }
            />
            <label className="format-toggle">
              <input
                type="checkbox"
                checked={frame.document.style.shrinkWithoutWrapping}
                onChange={(e) =>
                  style({
                    ...frame.document.style,
                    shrinkWithoutWrapping: e.target.checked,
                  })
                }
              />
              Shrink text without wrapping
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
          </div>
        </details>
        <details className="format-section">
          <summary>Text effects</summary>
          <div className="format-section-body">
            <label>
              Text color
              <input
                type="color"
                value={frame.document.style.foreground}
                onChange={(e) =>
                  style({ ...frame.document.style, foreground: e.target.value })
                }
              />
            </label>
            <label className="format-toggle">
              <input
                type="checkbox"
                checked={frame.document.style.dropShadow}
                onChange={(e) =>
                  style({
                    ...frame.document.style,
                    dropShadow: e.target.checked,
                  })
                }
              />
              Drop shadow
            </label>
            {frame.document.style.dropShadow && (
              <div className="shadow-options">
                <NumericSlider
                  label="Shadow angle"
                  unit="°"
                  value={frame.document.style.shadowAngle}
                  min={0}
                  max={360}
                  step={1}
                  precision={0}
                  change={(value) =>
                    style({ ...frame.document.style, shadowAngle: value })
                  }
                />
                <NumericSlider
                  label="Shadow offset"
                  unit=""
                  value={frame.document.style.shadowOffset}
                  min={0}
                  max={30}
                  step={0.5}
                  precision={2}
                  change={(value) =>
                    style({ ...frame.document.style, shadowOffset: value })
                  }
                />
                <NumericSlider
                  label="Shadow blur"
                  unit=""
                  value={frame.document.style.shadowBlur}
                  min={0}
                  max={30}
                  step={0.5}
                  precision={2}
                  change={(value) =>
                    style({ ...frame.document.style, shadowBlur: value })
                  }
                />
              </div>
            )}
            <label className="format-toggle">
              <input
                type="checkbox"
                checked={frame.document.style.textOutline}
                onChange={(e) =>
                  style({
                    ...frame.document.style,
                    textOutline: e.target.checked,
                  })
                }
              />
              Text outline
            </label>
            {frame.document.style.textOutline && (
              <div className="outline-options">
                <label>
                  Outline color
                  <input
                    type="color"
                    value={frame.document.style.outlineColor}
                    onChange={(e) =>
                      style({
                        ...frame.document.style,
                        outlineColor: e.target.value,
                      })
                    }
                  />
                </label>
                <NumericSlider
                  label="Outline width"
                  unit=""
                  value={frame.document.style.outlineWidth}
                  min={1}
                  max={6}
                  step={0.5}
                  precision={2}
                  change={(value) =>
                    style({ ...frame.document.style, outlineWidth: value })
                  }
                />
              </div>
            )}
            <label>
              Text background color
              <input
                type="color"
                value={frame.document.style.textBackground}
                onChange={(e) =>
                  style({
                    ...frame.document.style,
                    textBackground: e.target.value,
                  })
                }
              />
            </label>
            <NumericSlider
              label="Text background opacity"
              unit="%"
              value={Math.round(
                frame.document.style.textBackgroundOpacity * 100,
              )}
              min={0}
              max={100}
              change={(value) =>
                style({
                  ...frame.document.style,
                  textBackgroundOpacity: value / 100,
                })
              }
            />
          </div>
        </details>
        <details className="format-section">
          <summary>Slide background</summary>
          <div className="format-section-body">
            <label>
              Background
              <select
                value={frame.document.style.backgroundMedia ? "media" : "color"}
                onChange={(e) => {
                  if (e.target.value === "media") setMediaPicker("background");
                  else {
                    const { backgroundMedia, ...solid } = frame.document.style;
                    style(solid);
                  }
                }}
              >
                <option value="color">Solid color</option>
                <option value="media">Image/video</option>
              </select>
            </label>
            {frame.document.style.backgroundMedia ? (
              <button onClick={() => setMediaPicker("background")}>
                Change background media
              </button>
            ) : (
              <label>
                Background color
                <input
                  type="color"
                  value={frame.document.style.background}
                  onChange={(e) =>
                    style({
                      ...frame.document.style,
                      background: e.target.value,
                    })
                  }
                />
              </label>
            )}
          </div>
        </details>
        {!themeMode && base.kind === "song" && (
          <details className="format-section">
            <summary>Slide breaks</summary>
            <div className="format-section-body">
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
            </div>
          </details>
        )}
      </section>
    );
    return (
      <section className="visual-slide-editor" aria-label="Slide editor">
        {addMenu && (
          <div
            className="slide-add-options"
            ref={addMenuRef}
            style={{
              position: "fixed",
              top: menuPosition.top,
              left: menuPosition.left,
              bottom: "auto",
              right: "auto",
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setAddMenu(false);
                document
                  .querySelector<HTMLButtonElement>(".add-slide-circle")
                  ?.focus();
                e.stopPropagation();
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const buttons = Array.from(
                  e.currentTarget.querySelectorAll("button"),
                );
                const index = buttons.indexOf(
                  document.activeElement as HTMLButtonElement,
                );
                buttons[(index + 1) % buttons.length]?.focus();
              }
            }}
            role="menu"
            aria-label="New slide type"
          >
            <button role="menuitem" autoFocus onClick={() => add()}>
              Text slide
            </button>
            <button
              role="menuitem"
              onClick={() => {
                setAddMenu(false);
                setMediaPicker("slide");
              }}
            >
              Image/video slide
            </button>
          </div>
        )}

        {mediaPicker && (
          <MediaPicker
            token={mediaToken}
            close={() => setMediaPicker(null)}
            choose={(media) => {
              if (mediaPicker === "slide") add(media);
              else
                style({
                  ...historyRef.current.current.document.style,
                  backgroundMedia: media,
                });
              setMediaPicker(null);
            }}
          />
        )}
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
          {toolbarActions}
          {removeItem && (
            <button
              className="secondary editor-icon-button"
              aria-label="Delete item"
              title="Delete item"
              disabled={removeDisabled}
              onClick={removeItem}
            >
              <SlidesIcon name="trash" />
            </button>
          )}
          <button
            className="secondary editor-icon-button"
            aria-label="Undo"
            title="Undo"
            disabled={!history.past.length}
            onClick={undo}
          >
            <SlidesIcon name="undo" />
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
              {!mutable && !themeMode && " · ChordPro lyrics"}
            </h3>
            {selected ? (
              <SlideCanvas
                media={selected.media}
                text={selected.text}
                style={frame.document.style}
                playMedia
                mutedMedia
                label="Editing slide preview"
                editable={mutable && !selected.media}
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
            {sidebar &&
              createPortal(
                markThemeControls(
                  format,
                  frame.document.theme?.overrides,
                  resetThemeOverride,
                ),
                sidebar,
              )}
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
                    <div
                      className="slide-add-menu"
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setAddMenu(false);
                          e.stopPropagation();
                        }
                      }}
                    >
                      <button
                        aria-haspopup="menu"
                        aria-expanded={addMenu}
                        className="add-slide-circle"
                        aria-label="Add slide"
                        title="Add slide"
                        disabled={slides.length >= 50}
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setMenuPosition({
                            top: Math.max(
                              8,
                              Math.min(
                                window.innerHeight - 110,
                                rect.top - 105,
                              ),
                            ),
                            left: Math.max(
                              8,
                              Math.min(window.innerWidth - 210, rect.left),
                            ),
                          });
                          setAddMenu((value) => !value);
                        }}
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
                      media={slide.media}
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
        onClick={select}
        title="Drag to reorder; Space and arrow keys also work"
        {...attributes}
        {...listeners}
        aria-pressed={selected}
      >
        <SlideCanvas
          media={slide.media}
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
