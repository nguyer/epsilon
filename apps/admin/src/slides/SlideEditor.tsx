import { globalSettingsApp } from "../routes";
import { AppIcon } from "../AppIcon";
import { outputName } from "./OutputSettings";
import { ModalPresence } from "./Modal";
import { t as tr, localizeMessage } from "../i18n";
import { itemThemeId, itemThemeBinding } from "./theme-catalog";
import { markThemeControls, themeFieldLabel } from "./theme-controls";
import {
  themeChanges,
  audioActionOnSlide,
  audioActionsFor,
  slideAudioActionsInput,
  slideFontSizeRange,
  lyricBoxKey,
  type SlideBox,
  watermarkCorners,
  watermarkInput,
  countdownText,
  itemTiming,
  loopRange,
  type SlideAudioActions,
  type SlideTiming,
  transitionTypes,
  maxCustomSlides,
  resolveThemeStyle,
  type ThemeCatalog,
  type ThemeOverrides,
  type ThemeAppearance,
  type OutputThemeOverrides,
  type SlideOutput,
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
import {
  defaultSlideFontWeight,
  googleFontFamily,
  supportedLocalWeights,
  type SlideMedia,
} from "@church/slides-model";
import { SlideFontPicker } from "./SlideFontPicker";
import { createPortal } from "react-dom";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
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
import { ScripturePicker } from "./ScripturePicker";
import type { ScriptureSlide } from "./scripture-pagination";
import { SlideActionBadges, SlideLoopTiles } from "./SlideActionBadges";
import { CountdownStyleControls } from "./CountdownStyleControls";
import { SlideTimingControls, defaultCountdown } from "./SlideTimingControls";
import { SlideAudioControls } from "./SlideAudioControls";
import { ActionPopover, type PopoverAction } from "../SidebarItemMenu";
import { WorkspaceTabs } from "../WorkspaceNavigation";
import { AutoSave, type SaveStatus } from "./autosave";
import {
  initialFrame,
  frameSlides,
  recordChange,
  undoChange,
  toggleSlideAudioCue,
  setSlideLoopBoundary,
  removeSlide,
  duplicateSlide,
  reorderSlides,
  payload,
  type EditorFrame,
  type EditorDocument,
  type History,
} from "./editor-state";
export type SlideEditorHandle = {
  flush: () => Promise<boolean>;
  hasChanges: () => boolean;
};
type Props = {
  themeMode?: boolean;
  themeCatalog?: ThemeCatalog;
  outputs?: SlideOutput[];
  saveOutputThemes?: (
    overrides: OutputThemeOverrides,
    revision: number,
  ) => Promise<RecordState>;
  cachedMedia?: import("@church/slides-model").SlideMedia[];
  mediaToken: string;
  item: DeckItem;
  removed: boolean;
  connected: boolean;
  sidebar: HTMLElement | null;
  previewAudioRemoval?: (itemId: string | null) => void;
  saveAudioActions?: (
    data: import("@church/slides-model").SlideAudioActions,
    revision: number,
  ) => Promise<RecordState>;
  save: (
    data: unknown,
    revision: number,
    sourceHash: string,
  ) => Promise<RecordState>;
  done?: () => void;
  timingAction?: ReactNode;
  toolbarActions?: ReactNode;
  removeItem?: () => void;
  removeDisabled?: boolean;
  reload?: () => void;
  discard: () => void;
  presence: (draft: string) => void;
};
export const SlideEditor = forwardRef<SlideEditorHandle, Props>(
  function SlideEditor(
    {
      item,
      cachedMedia,
      mediaToken,
      themeMode = false,
      themeCatalog,
      outputs,
      saveOutputThemes,
      removed,
      connected,
      sidebar,
      save,
      saveAudioActions,
      previewAudioRemoval,
      done,
      reload,
      discard,
      presence,
      timingAction,
      toolbarActions,
      removeItem,
      removeDisabled,
    },
    ref,
  ) {
    const [inspector, setInspector] = useState<"format" | "actions">("format");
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
    const saveAudioRef = useRef(saveAudioActions);
    saveAudioRef.current = saveAudioActions;
    const [audioStatus, setAudioStatus] = useState<SaveStatus>({
      state: "saved",
    });
    const [audioWriter, setAudioWriter] = useState(() =>
      makeAudioWriter(item, writer),
    );
    const saveOutputThemesRef = useRef(saveOutputThemes);
    saveOutputThemesRef.current = saveOutputThemes;
    const [outputThemeStatus, setOutputThemeStatus] = useState<SaveStatus>({
      state: "saved",
    });
    const [outputThemeWriter, setOutputThemeWriter] = useState(() =>
      makeOutputThemeWriter(item),
    );
    const statuses = [status, audioStatus, outputThemeStatus];
    const saveStatus =
      statuses.find(({ state }) => state === "error" || state === "conflict") ??
      statuses.find(({ state }) => state !== "saved") ??
      status;
    const [dragging, setDragging] = useState(false),
      [confirm, setConfirm] = useState<"reload" | "discard" | null>(null);
    const [mediaPicker, setMediaPicker] = useState<
      "slide" | "background" | "watermark" | null
    >(null);
    const [scripturePicker, setScripturePicker] = useState(false);
    const [addMenu, setAddMenu] = useState(false);
    const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
    const addMenuRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (!addMenu) return;
      addMenuRef.current?.querySelector("button")?.focus();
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
    const slideList = useRef<HTMLDivElement>(null);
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
    function makeAudioWriter(
      source: DeckItem,
      slidesWriter: AutoSave<unknown>,
    ) {
      if (!saveAudioRef.current) return null;
      return new AutoSave<SlideAudioActions>(
        source.audioRevision ?? 0,
        audioActionsFor(source),
        async (data, revision) => {
          if (!(await slidesWriter.flush()))
            throw new Error(tr("Save the slide edits before saving actions."));
          const value = slideAudioActionsInput.parse(data);
          return saveAudioRef.current!(
            source.kind === "song" &&
              !value.startSlideId &&
              !value.stopSlideId &&
              (!value.timing || value.sourceHash === source.sourceHash)
              ? { ...value, sourceHash: source.sourceHash }
              : value,
            revision,
          );
        },
        setAudioStatus,
      );
    }
    function makeOutputThemeWriter(source: DeckItem) {
      if (!saveOutputThemesRef.current) return null;
      return new AutoSave<OutputThemeOverrides>(
        source.outputThemeRevision ?? 0,
        source.outputThemeOverrides ?? {},
        (overrides, revision) =>
          saveOutputThemesRef.current!(overrides, revision),
        setOutputThemeStatus,
      );
    }
    const frame = history.current,
      slides = frameSlides(base, frame.document),
      selected = slides.find((s) => s.id === frame.selected) ?? slides[0];
    const audioDraft = frame.document.audioActions ?? audioActionsFor(item);
    const audioItem = { ...item, slides, audioActions: audioDraft };
    const timing = itemTiming(audioItem);
    const selectedCountdown = selected
      ? timing?.slides[selected.id]?.countdown
      : undefined;
    const loop = loopRange(audioItem);
    const removingAudio =
      item.kind !== "song" &&
      !audioDraft.playlist.length &&
      audioActionsFor(item).playlist.length > 0;
    useEffect(() => {
      if (!removingAudio || !previewAudioRemoval) return;
      previewAudioRemoval(item.id);
      return () => previewAudioRemoval(null);
    }, [removingAudio, item.id, previewAudioRemoval]);
    const sensors = useSensors(
      useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
      useSensor(TouchSensor, {
        activationConstraint: { delay: 200, tolerance: 8 },
      }),
      useSensor(KeyboardSensor, {
        coordinateGetter: sortableKeyboardCoordinates,
      }),
    );
    const mutable = base.kind !== "song" && !themeMode;
    useImperativeHandle(
      ref,
      () => ({
        flush: async () =>
          (await writer.flush()) &&
          ((await audioWriter?.flush()) ?? true) &&
          ((await outputThemeWriter?.flush()) ?? true),
        hasChanges: () =>
          writer.pending ||
          writer.writing ||
          !!(audioWriter?.pending || audioWriter?.writing) ||
          !!(outputThemeWriter?.pending || outputThemeWriter?.writing),
      }),
      [writer, audioWriter, outputThemeWriter],
    );
    useEffect(() => {
      writer.activate();
      return () => writer.dispose();
    }, [writer]);
    useEffect(() => {
      audioWriter?.activate();
      return () => audioWriter?.dispose();
    }, [audioWriter]);
    useEffect(() => {
      if (
        !audioWriter ||
        audioWriter.writing ||
        (item.audioRevision ?? 0) <= audioWriter.revision
      )
        return;
      if (audioWriter.pending) {
        audioWriter.block(
          tr(
            "Another operator saved changes to this item. Your local edits are kept.",
          ),
        );
        return;
      }
      const data = audioActionsFor(item);
      const rebase = (entry: EditorFrame): EditorFrame => ({
        ...entry,
        document: { ...entry.document, audioActions: data },
      });
      const current = rebase(historyRef.current.current);
      const rebased = [...historyRef.current.past.map(rebase), current];
      const past = rebased
        .slice(0, -1)
        .filter(
          (entry, index) =>
            JSON.stringify(entry.document) !==
            JSON.stringify(rebased[index + 1].document),
        );
      historyRef.current = { current, past };
      setHistory({ current, past });
      setAudioWriter(makeAudioWriter(item, writer));
      setAudioStatus({ state: "saved" });
    }, [item.audioRevision, audioStatus.state, audioWriter, writer]);
    useEffect(() => {
      outputThemeWriter?.activate();
      return () => outputThemeWriter?.dispose();
    }, [outputThemeWriter]);
    useEffect(() => {
      if (!outputThemeWriter || outputThemeWriter.writing) return;
      if (
        removed ||
        (item.outputThemeRevision ?? 0) > outputThemeWriter.revision
      )
        outputThemeWriter.block(
          tr(
            "Another operator saved changes to this item. Your local edits are kept.",
          ),
        );
    }, [
      item.outputThemeRevision,
      outputThemeWriter,
      outputThemeStatus.state,
      removed,
    ]);
    useEffect(() => {
      const warn = (event: BeforeUnloadEvent) => {
        if (
          writer.pending ||
          writer.writing ||
          audioWriter?.pending ||
          audioWriter?.writing ||
          outputThemeWriter?.pending ||
          outputThemeWriter?.writing
        ) {
          event.preventDefault();
        }
      };
      window.addEventListener("beforeunload", warn);
      return () => window.removeEventListener("beforeunload", warn);
    }, [writer, audioWriter, outputThemeWriter]);
    useEffect(() => {
      const list = slideList.current;
      const tile = selectedRef.current;
      if (!list || !tile) return;
      const bounds = list.getBoundingClientRect();
      const { top, bottom } = tile.getBoundingClientRect();
      if (top < bounds.top) list.scrollTop += top - bounds.top;
      else if (bottom > bounds.bottom) list.scrollTop += bottom - bounds.bottom;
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
          tr(
            "The library, service item or shared theme changed. Your local edits are kept. Reload the saved version before continuing.",
          ),
        );
      else if (item.record.revision > writer.revision && !writer.writing)
        writer.block(
          tr(
            "Another operator saved changes to this item. Your local edits are kept.",
          ),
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
          tr(
            "The shared theme changed. Your draft is kept. Reload the saved version to review the new theme.",
          ),
        );
      seenTheme.current = next;
    }, [item.themeStamp, item.theme, writer]);
    async function retrySaving() {
      if (status.state === "error" && !(await writer.retry())) return;
      if (audioStatus.state === "error") await audioWriter?.retry();
      if (outputThemeStatus.state === "error") await outputThemeWriter?.retry();
    }
    const wasConnected = useRef(connected);
    useEffect(() => {
      if (connected && !wasConnected.current) void retrySaving();
      wasConnected.current = connected;
    }, [
      connected,
      status.state,
      audioStatus.state,
      outputThemeStatus.state,
      writer,
      audioWriter,
      outputThemeWriter,
    ]);
    function updateHistory(updated: History) {
      const previous = historyRef.current.current.document;
      const next = updated.current.document;
      historyRef.current = updated;
      setHistory(updated);
      const data = payload(base, next);
      if (JSON.stringify(payload(base, previous)) !== JSON.stringify(data))
        writer.change(data);
      if (
        next.audioActions &&
        JSON.stringify(previous.audioActions) !==
          JSON.stringify(next.audioActions)
      )
        audioWriter?.change(next.audioActions);
      const overrides = next.outputThemeOverrides ?? {};
      if (
        JSON.stringify(previous.outputThemeOverrides ?? {}) !==
        JSON.stringify(overrides)
      )
        outputThemeWriter?.change(overrides);
    }
    function commit(next: EditorFrame) {
      updateHistory(recordChange(historyRef.current, next));
    }
    function changeActions(next: SlideAudioActions) {
      const current = historyRef.current.current;
      commit({
        ...current,
        document: { ...current.document, audioActions: next },
      });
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
      updateHistory(undoChange(historyRef.current));
    }
    function remove(id: string) {
      commit(removeSlide(base, historyRef.current.current, id));
    }
    function changeSlideTiming(
      slideId: string,
      update: (value: SlideTiming) => SlideTiming,
    ) {
      const draft =
        historyRef.current.current.document.audioActions ?? audioDraft;
      const stale =
        item.kind === "song" && draft.sourceHash !== item.sourceHash;
      const timing = stale ? undefined : draft.timing;
      const slides = { ...timing?.slides };
      const current = update(slides[slideId] ?? {});
      if (Object.values(current).some((value) => value !== undefined))
        slides[slideId] = current;
      else delete slides[slideId];
      changeActions({
        ...draft,
        ...(stale
          ? {
              startSlideId: undefined,
              stopSlideId: undefined,
              sourceHash: item.sourceHash,
            }
          : {}),
        timing: { ...timing, slides },
      });
    }
    function thumbnailMenu(slide: Slide, number: number) {
      const actions: PopoverAction[] = [];
      if (mutable)
        actions.push(
          {
            id: "duplicate",
            label: tr("Duplicate"),
            icon: "copy",
            disabled: slides.length >= maxCustomSlides,
            choose: () =>
              commit(
                duplicateSlide(
                  base,
                  historyRef.current.current,
                  slide.id,
                  newSlideId(),
                ),
              ),
          },
          {
            id: "delete",
            label: tr("Delete"),
            icon: "trash",
            choose: () => remove(slide.id),
          },
        );
      if (saveAudioActions) {
        const current = audioActionOnSlide(audioItem, slide.id);
        const slideTiming = timing?.slides[slide.id];
        actions.push({
          id: "actions",
          label: tr("Actions"),
          icon: "audio",
          submenu: [
            ...(["start", "stop"] as const).map((action) => ({
              id: action,
              label: tr(action === "start" ? "Play audio" : "Stop audio"),
              icon: action === "start" ? "play" : "stop",
              selected: current === action,
              disabled: !connected || removed,
              choose: () =>
                changeActions(
                  toggleSlideAudioCue(
                    historyRef.current.current.document.audioActions ??
                      audioDraft,
                    item,
                    action,
                    slide.id,
                  ),
                ),
            })),
            ...(["first", "last"] as const).map((boundary) => ({
              id: "loop-" + boundary,
              label: tr(boundary === "first" ? "Start loop" : "Stop loop"),
              icon: "loop",
              selected: timing?.loop?.[boundary] === slide.id,
              disabled: !connected || removed,
              choose: () =>
                changeActions(
                  setSlideLoopBoundary(
                    historyRef.current.current.document.audioActions ??
                      audioDraft,
                    item,
                    slides,
                    boundary,
                    slide.id,
                  ),
                ),
            })),
            ...(slideTiming?.countdown || slide.media?.kind === "video"
              ? [
                  {
                    id: "auto-advance",
                    label: tr("Auto advance"),
                    icon: "forward",
                    selected: slideTiming?.countdown
                      ? slideTiming.countdown.advance
                      : slideTiming?.videoEnd === "advance",
                    disabled: !connected || removed,
                    choose: () =>
                      changeSlideTiming(slide.id, (current) =>
                        current.countdown
                          ? {
                              ...current,
                              countdown: {
                                ...current.countdown,
                                advance: !current.countdown.advance,
                              },
                            }
                          : {
                              ...current,
                              videoEnd:
                                current.videoEnd === "advance"
                                  ? undefined
                                  : "advance",
                            },
                      ),
                  },
                ]
              : []),
            ...(["show", "clear"] as const).map((action) => ({
              id: "watermark-" + action,
              label: tr(
                action === "show" ? "Show watermark" : "Clear watermark",
              ),
              icon: action === "show" ? "media" : "close",
              selected: slideTiming?.watermark === action,
              disabled: !connected || removed,
              choose: () =>
                changeSlideTiming(slide.id, (value) => ({
                  ...value,
                  watermark: value.watermark === action ? undefined : action,
                })),
            })),
          ],
        });
      }
      return (
        actions.length > 0 && (
          <ActionPopover
            label={tr("Actions for slide {v0}", { v0: number })}
            actions={actions}
            icon="more"
            className="slide-thumbnail-menu"
          />
        )
      );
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
    function changeBounds(slide: Slide, bounds?: SlideBox) {
      const current = historyRef.current.current;
      if (themeMode) {
        style({ ...current.document.style, textBox: bounds });
      } else if (
        base.kind === "song" &&
        slide.start !== undefined &&
        slide.end !== undefined
      ) {
        const key = lyricBoxKey(slide.start, slide.end);
        const lyricBoxes = { ...current.document.style.lyricBoxes };
        if (bounds) lyricBoxes[key] = bounds;
        else delete lyricBoxes[key];
        style({
          ...current.document.style,
          lyricBoxes: Object.keys(lyricBoxes).length ? lyricBoxes : undefined,
        });
      } else {
        commit({
          ...current,
          document: {
            ...current.document,
            slides: current.document.slides.map((entry) =>
              entry.id === slide.id ? { ...entry, bounds } : entry,
            ),
          },
        });
      }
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
    function add(
      media: (SlideMedia | undefined)[] = [undefined],
      countdown = false,
      scripture?: ScriptureSlide[],
    ) {
      setAddMenu(false);
      const current = historyRef.current.current;
      const additions = scripture
        ? scripture.map((slide) => ({ id: newSlideId(), ...slide }))
        : media.map((asset) => ({
            id: newSlideId(),
            text: "",
            ...(asset ? { media: asset } : {}),
          }));
      if (
        !mutable ||
        !additions.length ||
        current.document.slides.length + additions.length > maxCustomSlides
      )
        return;
      const actions = current.document.audioActions ?? audioDraft;
      if (countdown) setInspector("actions");
      commit({
        document: {
          ...current.document,
          slides: [...current.document.slides, ...additions],
          ...(countdown
            ? {
                audioActions: {
                  ...actions,
                  timing: {
                    ...actions.timing,
                    slides: {
                      ...actions.timing?.slides,
                      [additions[0].id]: { countdown: defaultCountdown },
                    },
                  },
                },
              }
            : {}),
        },
        selected: additions[0].id,
      });
    }
    function reset() {
      if (
        writer.writing ||
        audioWriter?.writing ||
        outputThemeWriter?.writing ||
        removed
      )
        return;
      writer.dispose();
      audioWriter?.dispose();
      outputThemeWriter?.dispose();
      const current = structuredClone(item);
      const next = makeWriter(current);
      setBase(current);
      setHistory({ current: initialFrame(current), past: [] });
      setWriter(next);
      setAudioWriter(makeAudioWriter(current, next));
      setOutputThemeWriter(makeOutputThemeWriter(current));
      setOutputThemeStatus({ state: "saved" });
      setAudioStatus({ state: "saved" });
      setStatus({ state: "saved" });
      setConfirm(null);
    }
    useEffect(() => {
      function keydown(event: KeyboardEvent) {
        if (globalSettingsApp(location.pathname)) return;
        const target =
          event.target instanceof HTMLElement ? event.target : null;
        const typing =
          !!target?.closest("dialog,input,textarea,select,[role=textbox]") ||
          !!target?.isContentEditable;
        if (
          target?.closest("[popover]:popover-open, .slide-thumbnail-menu") ||
          mediaPicker ||
          scripturePicker ||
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
    }, [
      dragging,
      mutable,
      selected,
      slides,
      writer,
      mediaPicker,
      scripturePicker,
      addMenu,
    ]);
    const watermark = frame.document.style.watermark;
    const liveOutputs =
      outputs?.filter(({ kind }) => kind === "audience") ?? [];
    const itemOutputOverrides = new Map(
      Object.entries(frame.document.outputThemeOverrides ?? {}),
    );
    const visibleThemeOverrides = Object.keys(
      frame.document.theme?.overrides ?? {},
    ).filter(
      (key) => key !== "textMarginHorizontal" && key !== "textMarginVertical",
    );
    const format = (
      <section className="editor-format" aria-label={tr("Slide formatting")}>
        {themeMode && <h2>{tr("Style")}</h2>}
        <p className="muted">
          {themeMode
            ? tr("Used by items linked to this theme")
            : tr("Applies to this item's slides")}
        </p>
        {!themeMode && themeCatalog && (
          <div className="theme-selection">
            <label>
              {tr("Theme")}
              <select
                value={itemThemeId(
                  frame.document.theme,
                  themeCatalog,
                  item.serviceDefaultThemeId,
                )}
                onChange={(e) => applyTheme(e.target.value)}
              >
                <option value="custom">{tr("Custom formatting")}</option>
                {themeCatalog.themes.map((theme) => (
                  <option key={theme.id} value={theme.id}>
                    {theme.id === themeCatalog.defaultThemeId
                      ? tr("Default")
                      : theme.name}
                  </option>
                ))}
              </select>
            </label>
            {frame.document.theme && (
              <p className="muted">
                {tr("Inheriting theme settings")}
                {Object.keys(frame.document.theme.overrides).length
                  ? tr(" · {v0} overrides", {
                      v0: Object.keys(frame.document.theme.overrides).length,
                    })
                  : ""}
              </p>
            )}
            {visibleThemeOverrides.length > 0 && (
              <details className="theme-overrides">
                <summary>{tr("Item overrides")}</summary>
                {visibleThemeOverrides.map((key) => (
                  <div className="theme-override" key={key}>
                    <span>{themeFieldLabel(key)}</span>
                    <button
                      onClick={() => resetThemeOverride(key)}
                      aria-label={tr("Reset {v0} to theme", {
                        v0: themeFieldLabel(key),
                      })}
                    >
                      {tr("Reset to theme")}
                    </button>
                  </div>
                ))}
                <button onClick={() => resetThemeOverride()}>
                  {tr("Reset all overrides")}
                </button>
              </details>
            )}
          </div>
        )}
        {!themeMode &&
          themeCatalog &&
          outputThemeWriter &&
          liveOutputs.length > 0 && (
            <details className="format-section">
              <summary>{tr("Live output themes")}</summary>
              <div className="format-section-body">
                {liveOutputs.map((output) => (
                  <label key={output.id}>
                    {outputName(output)}
                    <select
                      value={itemOutputOverrides.get(output.id) ?? ""}
                      onChange={(event) => {
                        const current = historyRef.current.current;
                        const overrides = new Map(
                          Object.entries(
                            current.document.outputThemeOverrides ?? {},
                          ),
                        );
                        if (event.currentTarget.value)
                          overrides.set(output.id, event.currentTarget.value);
                        else overrides.delete(output.id);
                        commit({
                          ...current,
                          document: {
                            ...current.document,
                            outputThemeOverrides: Object.fromEntries(overrides),
                          },
                        });
                      }}
                    >
                      <option value="">{tr("Follow output theme")}</option>
                      {themeCatalog.themes.map((theme) => (
                        <option key={theme.id} value={theme.id}>
                          {theme.id === themeCatalog.defaultThemeId
                            ? tr("Default")
                            : theme.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </details>
          )}
        <details className="format-section" open>
          <summary>{tr("Typography")}</summary>
          <div className="format-section-body">
            <SlideFontPicker
              value={frame.document.style.font}
              choose={(font) => {
                const fontWeight = defaultSlideFontWeight(font);
                style({
                  ...frame.document.style,
                  font,
                  fontWeight,
                  bold: fontWeight >= 700,
                });
              }}
            />
            {(googleFontFamily(frame.document.style.font) ||
              (supportedLocalWeights(frame.document.style.font)?.length ?? 0) >
                1) && (
              <label>
                {tr("Font weight")}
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
                  {fontWeights
                    .filter(({ value }) => {
                      const available = supportedLocalWeights(
                        frame.document.style.font,
                      );
                      return (
                        !available ||
                        available.includes(value) ||
                        value === resolvedFontWeight(frame.document.style)
                      );
                    })
                    .map((weight) => (
                      <option key={weight.value} value={weight.value}>
                        {tr(
                          weight.label === "Light"
                            ? "fontWeight.light"
                            : weight.label,
                        )}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <div
              className="text-style-toggles"
              role="group"
              aria-label={tr("Text style")}
            >
              {(
                [
                  { key: "bold", label: tr("Bold"), icon: "bold" },
                  { key: "italic", label: tr("Italic"), icon: "italic" },
                  { key: "allCaps", label: tr("All caps"), icon: "capitalA" },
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
                                ? defaultSlideFontWeight(
                                    frame.document.style.font,
                                  )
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
              label={tr("Text size")}
              value={frame.document.style.fontSize}
              min={slideFontSizeRange.min}
              max={slideFontSizeRange.max}
              change={(value) =>
                style({ ...frame.document.style, fontSize: value })
              }
            />
            <NumericSlider
              label={tr("Line height")}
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
              {tr("Shrink text without wrapping")}
            </label>
            <fieldset className="slide-alignment" aria-label={tr("Alignment")}>
              <legend>{tr("Alignment")}</legend>
              <div className="text-style-toggles">
                {(
                  [
                    ["left", "Left", "alignLeft"],
                    ["center", "Center", "alignCenter"],
                  ] as const
                ).map(([align, label, icon]) => (
                  <button
                    type="button"
                    key={align}
                    aria-label={tr(label)}
                    title={tr(label)}
                    aria-pressed={frame.document.style.align === align}
                    onClick={() => style({ ...frame.document.style, align })}
                  >
                    <SlidesIcon name={icon} />
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset
              className="slide-alignment"
              aria-label={tr("Vertical alignment")}
            >
              <legend>{tr("Vertical alignment")}</legend>
              <div className="text-style-toggles">
                {(
                  [
                    ["top", "Top", "alignTop"],
                    ["center", "Center", "alignMiddle"],
                    ["bottom", "Bottom", "alignBottom"],
                  ] as const
                ).map(([verticalAlign, label, icon]) => (
                  <button
                    type="button"
                    key={verticalAlign}
                    aria-label={tr(label)}
                    title={tr(label)}
                    aria-pressed={
                      (frame.document.style.verticalAlign ?? "center") ===
                      verticalAlign
                    }
                    onClick={() =>
                      style({ ...frame.document.style, verticalAlign })
                    }
                  >
                    <SlidesIcon name={icon} />
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
        </details>
        <details className="format-section">
          <summary>{tr("Text effects")}</summary>
          <div className="format-section-body">
            <label>
              {tr("Text color")}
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
              {tr("Drop shadow")}
            </label>
            {frame.document.style.dropShadow && (
              <div className="shadow-options">
                <NumericSlider
                  label={tr("Shadow angle")}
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
                  label={tr("Shadow offset")}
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
                  label={tr("Shadow blur")}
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
              {tr("Text outline")}
            </label>
            {frame.document.style.textOutline && (
              <div className="outline-options">
                <label>
                  {tr("Outline color")}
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
                  label={tr("Outline width")}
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
              {tr("Text background color")}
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
              label={tr("Text background opacity")}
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
          <summary>{tr("Slide background")}</summary>
          <div className="format-section-body">
            <label>
              {tr("Background")}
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
                <option value="color">{tr("Solid color")}</option>
                <option value="media">{tr("Image/video")}</option>
              </select>
            </label>
            {frame.document.style.backgroundMedia ? (
              <button onClick={() => setMediaPicker("background")}>
                {tr("Change background media")}
              </button>
            ) : (
              <label>
                {tr("Background color")}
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
        <details className="format-section" aria-label={tr("Watermark")}>
          <summary>{tr("Watermark")}</summary>
          <div className="format-section-body">
            <button
              type="button"
              className="secondary"
              onClick={() => setMediaPicker("watermark")}
            >
              {tr(
                frame.document.style.watermark
                  ? "Change watermark image"
                  : "Choose watermark image",
              )}
            </button>
            {watermark && (
              <>
                <fieldset className="slide-alignment">
                  <legend>{tr("Corner")}</legend>
                  <div className="watermark-corners">
                    {watermarkCorners.map((corner, index) => {
                      const label = tr(
                        [
                          "Top left",
                          "Top right",
                          "Bottom left",
                          "Bottom right",
                        ][index],
                      );
                      return (
                        <button
                          type="button"
                          key={corner}
                          className={corner}
                          aria-label={label}
                          title={label}
                          aria-pressed={watermark.corner === corner}
                          onClick={() =>
                            style({
                              ...frame.document.style,
                              watermark: { ...watermark, corner },
                            })
                          }
                        />
                      );
                    })}
                  </div>
                </fieldset>
                <NumericSlider
                  label={tr("Opacity")}
                  unit="%"
                  min={0}
                  max={100}
                  value={watermark.opacity}
                  change={(opacity) =>
                    style({
                      ...frame.document.style,
                      watermark: { ...watermark, opacity },
                    })
                  }
                />
                <NumericSlider
                  label={tr("Size")}
                  unit="%"
                  min={1}
                  max={50}
                  value={watermark.size}
                  change={(size) =>
                    style({
                      ...frame.document.style,
                      watermark: { ...watermark, size },
                    })
                  }
                />
                <NumericSlider
                  label={tr("Distance from edge")}
                  unit="%"
                  min={0}
                  max={25}
                  value={watermark.inset}
                  change={(inset) =>
                    style({
                      ...frame.document.style,
                      watermark: { ...watermark, inset },
                    })
                  }
                />
                <button
                  type="button"
                  className="secondary"
                  onClick={() =>
                    style({ ...frame.document.style, watermark: undefined })
                  }
                >
                  {tr("Remove watermark")}
                </button>
              </>
            )}
          </div>
        </details>
        <details className="format-section">
          <summary>{tr("Transitions")}</summary>
          <div className="format-section-body">
            {(["content", "background"] as const).map((part) => {
              const key =
                part === "content"
                  ? "contentTransition"
                  : "backgroundTransition";
              const timeKey =
                part === "content"
                  ? "contentTransitionMs"
                  : "backgroundTransitionMs";
              const current = frame.document.style;
              return (
                <div className="slide-transition-field" key={part}>
                  <label>
                    {part === "content"
                      ? tr("Content transition")
                      : tr("Background transition")}
                    <select
                      value={current[key]}
                      onChange={(event) =>
                        style({
                          ...current,
                          [key]: event.target
                            .value as (typeof current)[typeof key],
                        })
                      }
                    >
                      {transitionTypes.map((type) => (
                        <option value={type} key={type}>
                          {type === "cut"
                            ? tr("Cut")
                            : type === "fade"
                              ? tr("Crossfade")
                              : tr("Fade out then in")}
                        </option>
                      ))}
                    </select>
                  </label>
                  {current[key] !== "cut" && (
                    <NumericSlider
                      label={
                        part === "content"
                          ? tr("Content transition time")
                          : tr("Background transition time")
                      }
                      value={current[timeKey] / 1000}
                      min={0}
                      max={5}
                      step={0.1}
                      precision={2}
                      unit="s"
                      change={(value) =>
                        style({
                          ...current,
                          [timeKey]: Math.round(value * 1000),
                        })
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        </details>
        {(themeMode || base.kind === "song") && (
          <details className="format-section">
            <summary>{tr("Slide breaks")}</summary>
            <div className="format-section-body">
              <label>
                {tr("Max lines per slide")}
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
              {!themeMode && (
                <>
                  <p>{tr("Lyrics and order come from ChordPro.")}</p>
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
                </>
              )}
            </div>
          </details>
        )}
      </section>
    );
    return (
      <section className="visual-slide-editor" aria-label={tr("Slide editor")}>
        <div
          className="slide-add-options menu-surface animated-popout popout-above"
          inert={!addMenu}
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
              const step = e.key === "ArrowDown" ? 1 : -1;
              buttons[
                (index + step + buttons.length) % buttons.length
              ]?.focus();
            }
          }}
          role="menu"
          aria-label={tr("New slide type")}
        >
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            onClick={() => add()}
          >
            <AppIcon name="text" />
            {tr("Text slide")}
          </button>
          {saveAudioActions && (
            <button
              type="button"
              className="menu-item"
              role="menuitem"
              onClick={() => add([undefined], true)}
            >
              <AppIcon name="clock" />
              {tr("Countdown slide")}
            </button>
          )}
          <button
            role="menuitem"
            type="button"
            className="menu-item"
            onClick={() => {
              setAddMenu(false);
              setMediaPicker("slide");
            }}
          >
            <AppIcon name="media" />
            {tr("Image/video/PDF slide")}
          </button>
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            disabled={!!cachedMedia}
            onClick={() => {
              setAddMenu(false);
              setScripturePicker(true);
            }}
          >
            <AppIcon name="bible" />
            {tr("Scripture slide")}
          </button>
        </div>

        <ModalPresence>
          {scripturePicker && (
            <ScripturePicker
              token={mediaToken}
              style={frame.document.style}
              remaining={maxCustomSlides - frame.document.slides.length}
              close={() => setScripturePicker(false)}
              choose={(scripture) => {
                add(undefined, false, scripture);
                setScripturePicker(false);
              }}
            />
          )}
        </ModalPresence>
        <ModalPresence>
          {mediaPicker === "slide" && (
            <MediaPicker
              cachedMedia={cachedMedia}
              multiple
              maxSelection={maxCustomSlides - frame.document.slides.length}
              token={mediaToken}
              close={() => setMediaPicker(null)}
              choose={(media) => {
                add(media);
                setMediaPicker(null);
              }}
            />
          )}
        </ModalPresence>
        <ModalPresence>
          {mediaPicker === "background" && (
            <MediaPicker
              cachedMedia={cachedMedia}
              token={mediaToken}
              close={() => setMediaPicker(null)}
              choose={(media) => {
                style({
                  ...historyRef.current.current.document.style,
                  backgroundMedia: media,
                });
                setMediaPicker(null);
              }}
            />
          )}
        </ModalPresence>
        <ModalPresence>
          {mediaPicker === "watermark" && (
            <MediaPicker
              cachedMedia={cachedMedia}
              kind="image"
              token={mediaToken}
              close={() => setMediaPicker(null)}
              choose={(image) => {
                if (image.kind !== "image") return;
                const current = historyRef.current.current.document.style;
                style({
                  ...current,
                  watermark: watermarkInput.parse({
                    ...current.watermark,
                    image,
                  }),
                });
                setMediaPicker(null);
              }}
            />
          )}
        </ModalPresence>
        <div className="editor-toolbar">
          <h2>{base.title}</h2>
          <span role="status" className={`autosave-status ${saveStatus.state}`}>
            {saveStatus.state === "saved"
              ? cachedMedia
                ? tr("Saved on this device")
                : tr("Saved")
              : saveStatus.state === "pending"
                ? tr("Changes pending")
                : saveStatus.state === "saving"
                  ? tr("Saving…")
                  : saveStatus.state === "conflict"
                    ? tr("Save conflict")
                    : tr("Not saved")}
          </span>
          {toolbarActions}
          {removeItem && (
            <button
              className="secondary editor-icon-button"
              aria-label={tr("Delete item")}
              title={tr("Delete item")}
              disabled={removeDisabled}
              onClick={removeItem}
            >
              <SlidesIcon name="trash" />
            </button>
          )}
          <button
            className="secondary editor-icon-button"
            aria-label={tr("Undo")}
            title={tr("Undo")}
            disabled={!history.past.length}
            onClick={undo}
          >
            <SlidesIcon name="undo" />
          </button>
          {timingAction}
          {done && <button onClick={done}>{tr("Done editing")}</button>}
        </div>
        {(saveStatus.state === "error" || saveStatus.state === "conflict") && (
          <div className="editor-save-error" role="alert">
            <p>
              {saveStatus.message}{" "}
              {tr("Your local draft is still in this editor.")}
            </p>
            <div className="slides-controls">
              {saveStatus.state === "error" && (
                <button
                  disabled={!connected}
                  onClick={() => void retrySaving()}
                >
                  {tr("Retry saving")}
                </button>
              )}
              <button
                disabled={
                  writer.writing ||
                  audioWriter?.writing ||
                  outputThemeWriter?.writing ||
                  removed
                }
                onClick={() => setConfirm("reload")}
              >
                {tr("Reload saved version")}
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
                {tr("Export local draft")}
              </button>
              <button onClick={() => setConfirm("discard")}>
                {tr("Discard unsaved edits")}
              </button>
            </div>
            {confirm && (
              <div>
                <p>
                  {confirm === "reload"
                    ? tr(
                        "Replace your local draft with the latest saved version?",
                      )
                    : tr(
                        "Leave edit mode and discard only the edits that have not saved?",
                      )}
                </p>
                <button
                  onClick={() =>
                    confirm === "reload" ? (reload ?? reset)() : discard()
                  }
                >
                  {confirm === "reload"
                    ? tr("Reload saved version")
                    : tr("Discard unsaved edits")}
                </button>
                <button className="secondary" onClick={() => setConfirm(null)}>
                  {tr("Keep editing")}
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
            <div className="editor-preview-heading">
              <h3>
                {selected
                  ? tr("Slide {v0}", {
                      v0: slides.findIndex((s) => s.id === selected.id) + 1,
                    })
                  : tr("No slide selected")}
                {!mutable && !themeMode && tr(" · ChordPro lyrics")}
              </h3>
              {selected &&
                (themeMode ? frame.document.style.textBox : selected.bounds) &&
                connected &&
                !removed && (
                  <button
                    type="button"
                    className="secondary preview-box-reset"
                    aria-label={tr("Reset box")}
                    title={tr("Reset box")}
                    onClick={() => changeBounds(selected)}
                  >
                    <AppIcon name="reload" />
                  </button>
                )}
            </div>
            {selected ? (
              <SlideCanvas
                media={selected.media}
                bounds={selected.bounds}
                onBoundsChange={
                  connected && !removed
                    ? (bounds) => changeBounds(selected, bounds)
                    : undefined
                }
                reference={selected.reference}
                watermark={frame.document.style.watermark}
                countdown={selectedCountdown}
                cueKey={selected.id}
                text={
                  selectedCountdown
                    ? countdownText(
                        selectedCountdown.mode === "duration"
                          ? selectedCountdown.seconds * 1000
                          : null,
                        0,
                      )
                    : selected.text
                }
                style={frame.document.style}
                playMedia
                mutedMedia
                label={tr("Editing slide preview")}
                editable={
                  mutable &&
                  !selected.reference &&
                  !selected.media &&
                  !selectedCountdown
                }
                onCountdownTextChange={
                  mutable &&
                  !selected.reference &&
                  selectedCountdown &&
                  connected &&
                  !removed
                    ? (position, text) => {
                        const draft =
                          historyRef.current.current.document.audioActions ??
                          audioDraft;
                        const current = draft.timing?.slides[selected.id];
                        if (!current?.countdown) return;
                        changeActions({
                          ...draft,
                          timing: {
                            ...draft.timing,
                            slides: {
                              ...draft.timing?.slides,
                              [selected.id]: {
                                ...current,
                                countdown: {
                                  ...current.countdown,
                                  [position]: text || undefined,
                                },
                              },
                            },
                          },
                        });
                      }
                    : undefined
                }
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
                  ? tr("Use + below to add a slide.")
                  : tr("No lyrics found in this ChordPro chart.")}
              </div>
            )}
          </div>
          <div
            className="editor-split-handle"
            role="separator"
            aria-label={tr("Resize preview and slides")}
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
          <div
            className="editor-slide-list"
            ref={slideList}
            role="region"
            aria-label={tr("Slides")}
          >
            {sidebar &&
              createPortal(
                <>
                  {!themeMode && (
                    <WorkspaceTabs
                      label={tr("Slide editing controls")}
                      value={inspector}
                      items={[
                        { id: "format", label: tr("Style") },
                        { id: "actions", label: tr("Actions") },
                      ]}
                      choose={(id) =>
                        setInspector(id === "actions" ? "actions" : "format")
                      }
                    />
                  )}
                  {inspector === "format" &&
                    selected &&
                    selectedCountdown &&
                    !themeMode && (
                      <CountdownStyleControls
                        countdown={selectedCountdown}
                        style={frame.document.style}
                        change={(style) => {
                          const current = timing?.slides[selected.id];
                          changeActions({
                            ...audioDraft,
                            timing: {
                              ...timing,
                              slides: {
                                ...timing?.slides,
                                [selected.id]: {
                                  ...current,
                                  countdown: { ...selectedCountdown, style },
                                },
                              },
                            },
                          });
                        }}
                      />
                    )}
                  {inspector === "format" &&
                    markThemeControls(
                      format,
                      frame.document.theme?.overrides,
                      resetThemeOverride,
                    )}
                  {saveAudioActions && (
                    <div hidden={inspector !== "actions"}>
                      <SlideAudioControls
                        draft={audioDraft}
                        change={changeActions}
                        item={item}
                        slides={slides}
                        token={mediaToken}
                        disabled={!connected || removed}
                      />
                      <SlideTimingControls
                        item={item}
                        slides={slides}
                        selected={selected}
                        draft={audioDraft}
                        change={changeActions}
                        disabled={!connected || removed}
                      />
                    </div>
                  )}
                </>,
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
                    <SlideLoopTiles
                      range={loop}
                      tiles={slides.map((slide, n) => (
                        <SortableSlide
                          key={slide.id}
                          slide={slide}
                          number={n + 1}
                          style={frame.document.style}
                          selected={selected?.id === slide.id}
                          select={() => select(slide.id)}
                          menu={thumbnailMenu(slide, n + 1)}
                          looped={!!loop && n >= loop.first && n <= loop.last}
                          timing={timing?.slides[slide.id]}
                          selectedRef={selectedRef}
                          audioAction={audioActionOnSlide(audioItem, slide.id)}
                        />
                      ))}
                    />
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
                        aria-label={tr("Add slide")}
                        title={tr("Add slide")}
                        disabled={slides.length >= maxCustomSlides}
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setMenuPosition({
                            top: Math.max(
                              8,
                              Math.min(
                                window.innerHeight - 165,
                                rect.top - 160,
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
                <SlideLoopTiles
                  range={loop}
                  tiles={slides.map((slide, n) => (
                    <div
                      key={slide.id}
                      className="editor-slide-card song-slide-card"
                    >
                      <button
                        ref={
                          selected?.id === slide.id ? selectedRef : undefined
                        }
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
                          bounds={slide.bounds}
                          reference={slide.reference}
                          text={slide.text}
                          style={frame.document.style}
                          label={tr("Song slide {v0}", { v0: n + 1 })}
                        />
                        {!themeMode && (
                          <SlideActionBadges
                            slide={slide}
                            timing={timing?.slides[slide.id]}
                            looped={!!loop && n >= loop.first && n <= loop.last}
                            audio={audioActionOnSlide(audioItem, slide.id)}
                          />
                        )}
                        <span>
                          {n + 1} · {slide.section}
                        </span>
                      </button>
                      {!themeMode && thumbnailMenu(slide, n + 1)}
                    </div>
                  ))}
                />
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
  menu,
  selectedRef,
  audioAction,
  looped,
  timing,
}: {
  slide: Slide;
  number: number;
  style: SlideStyle;
  selected: boolean;
  select: () => void;
  menu: ReactNode;
  selectedRef: RefObject<HTMLButtonElement | null>;
  audioAction: ReturnType<typeof audioActionOnSlide>;
  looped?: boolean;
  timing?: SlideTiming;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: slide.id });
  const countdown = timing?.countdown;
  return (
    <div
      ref={setNodeRef}
      className={`editor-slide-card ${isDragging ? "dragging" : ""}`}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
      <button
        ref={selected ? selectedRef : undefined}
        className={selected ? "slide-tile selected" : "slide-tile"}
        aria-label={tr("Select slide {v0}", { v0: number })}
        onClick={select}
        title={tr("Drag to reorder; Space and arrow keys also work")}
        {...attributes}
        {...listeners}
        aria-describedby={
          audioAction
            ? [attributes["aria-describedby"], "slide-audio-" + slide.id].join(
                " ",
              )
            : attributes["aria-describedby"]
        }
        aria-pressed={selected}
      >
        <SlideCanvas
          media={slide.media}
          bounds={slide.bounds}
          reference={slide.reference}
          countdown={countdown}
          text={
            countdown
              ? countdownText(
                  countdown.mode === "duration"
                    ? countdown.seconds * 1000
                    : null,
                  0,
                )
              : slide.text
          }
          style={style}
          label={tr("Slide {v0}", { v0: number })}
        />
        <SlideActionBadges
          id={"slide-audio-" + slide.id}
          slide={slide}
          audio={audioAction}
          timing={timing}
          looped={looped}
        />
        <span>
          {number}
          {slide.section ? tr(" · {v0}", { v0: slide.section }) : ""}
        </span>
      </button>
      {menu}
    </div>
  );
}

function newSlideId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
