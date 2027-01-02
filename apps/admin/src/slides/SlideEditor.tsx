import { sectionLabel } from "./section-label";
import {
  LyricSession,
  activeLyricLine,
  lyricEditorSlides,
  updateLyricInput,
  type LyricStore,
  type LyricDraft,
} from "./lyric-session";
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
  lyricSlides,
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
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import { NumericSlider } from "./NumericSlider";
import { fontWeights, resolvedFontWeight } from "@church/slides-model";
import { SlidesIcon } from "./SlidesIcon";
import type { ServiceDrop } from "./service-media";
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
  AutoScrollActivator,
  DndContext,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  type SortingStrategy,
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
import { useSlideMotion } from "./use-slide-motion";
import { useSlideMarquee } from "./use-slide-marquee";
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
  clickSlide,
  selectAllSlides,
  clearSlideGroup,
  selectionFor,
  selectGroup,
  reordered,
  slideListEnd,
  pastLastSlide,
  initialFrame,
  frameSlides,
  recordChange,
  undoChange,
  toggleSlideAudioCue,
  setSlideLoopBoundary,
  removeSlide,
  duplicateSlide,
  copySlides,
  pasteSlides,
  type SlideClipboard,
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
  service?: ServiceDrop["service"];
  clipboard?: RefObject<SlideClipboard>;
  initialSlideId?: string;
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
  done?: (slideIndex: number) => void;
  lyricStore?: LyricStore;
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
      clipboard,
      service,
      initialSlideId,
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
      lyricStore,
      timingAction,
      toolbarActions,
      removeItem,
      removeDisabled,
    },
    ref,
  ) {
    const [drop, setDrop] = useState<ServiceDrop>();
    const [draggingFiles, setDraggingFiles] = useState(false);
    const [pasteFull, setPasteFull] = useState(false);
    useEffect(() => {
      if (!pasteFull) return;
      const timer = window.setTimeout(() => setPasteFull(false), 4000);
      return () => window.clearTimeout(timer);
    }, [pasteFull]);
    const [inspector, setInspector] = useState<"format" | "actions">("format");
    const [base, setBase] = useState(() => structuredClone(item));
    const [history, setHistory] = useState<History>(() => ({
      current: initialFrame(item, initialSlideId),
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
    const [lyricStatus, setLyricStatus] = useState<SaveStatus>({
      state: "saved",
    });
    const statuses = [lyricStatus, status, audioStatus, outputThemeStatus];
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
    const motion = useSlideMotion(slideList);
    function finishDrag() {
      motion.capture();
      setDragging(false);
    }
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

    // Style and action writes must use the hash of the last completed chart
    // write, including when Undo restores an older chart.
    const writes = useRef(Promise.resolve());
    function orderedWrite<T>(write: () => Promise<T>): Promise<T> {
      const result = writes.current.then(write);
      writes.current = result.then(
        () => {},
        () => {},
      );
      return result;
    }
    function makeWriter(source: DeckItem) {
      return new AutoSave<unknown>(
        source.record.revision,
        payload(source, initialFrame(source).document),
        (data, revision) =>
          orderedWrite(() =>
            saveRef.current(
              data,
              revision,
              lyricSession.current?.current.sourceHash ?? source.sourceHash,
            ),
          ),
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
          return orderedWrite(() => {
            const session = lyricSession.current;
            const hash = session?.current.sourceHash ?? source.sourceHash;
            const own =
              !value.sourceHash ||
              value.sourceHash === source.sourceHash ||
              session?.accepts(value.sourceHash);
            return saveAudioRef.current!(
              source.kind === "song" && own
                ? { ...value, sourceHash: hash }
                : value,
              revision,
            );
          });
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
    const frame = history.current;
    const marquee = useSlideMarquee(
      frame.selection ?? (frame.selected ? [frame.selected] : []),
      (ids) => setSelection(selectGroup(historyRef.current.current, ids)),
      clearGroup,
    );
    const lyricSession = useRef<LyricSession | null>(null);
    const [loadedLyrics, refreshLyrics] = useState(0);
    const draft = frame.document.lyrics;
    const lyrics = frame.editingLyrics ? draft : undefined;
    const previewLines = useMemo(
      () => (draft ? lyricSession.current?.lines(draft) : undefined),
      [draft, loadedLyrics],
    );
    const previewSlides =
      previewLines &&
      lyricEditorSlides(
        lyricSlides(previewLines, frame.document.style),
        lyrics,
      );
    const slides: Slide[] = previewSlides ?? frameSlides(base, frame.document);
    const activeLine = lyrics && activeLyricLine(lyrics);
    const selected =
      (activeLine !== undefined &&
        slides.find(
          (s) =>
            s.start !== undefined &&
            s.end !== undefined &&
            s.start <= activeLine &&
            s.end >= activeLine,
        )) ||
      slides.find((s) => s.id === frame.selected) ||
      slides[0];
    const actions = frame.document.audioActions ?? audioActionsFor(item);
    const audioDraft =
      item.kind === "song" &&
      actions.sourceHash &&
      lyricSession.current?.accepts(actions.sourceHash) &&
      lyricSession.current.accepts(item.sourceHash) &&
      item.audioActions?.sourceHash === item.sourceHash
        ? { ...actions, sourceHash: item.sourceHash }
        : actions;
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
    const storeRef = useRef(lyricStore);
    storeRef.current = removed ? undefined : lyricStore;
    // Warm the source map without delaying the editor or locking the preview.
    const originalChart = useRef<{
      base: DeckItem;
      value: Promise<string>;
    } | null>(null);
    const hasLyricStore = !!lyricStore;
    useEffect(() => {
      if (!hasLyricStore || !storeRef.current || !base.arrangementId) return;
      const request = { base, value: storeRef.current.load(base) };
      originalChart.current = request;
      void request.value.catch(() => {
        if (originalChart.current === request) originalChart.current = null;
      });
      return () => {
        if (originalChart.current === request) originalChart.current = null;
      };
    }, [base, hasLyricStore]);
    useEffect(() => () => lyricSession.current?.writer.dispose(), []);
    const lyricEditable =
      !!lyricStore &&
      !themeMode &&
      base.kind === "song" &&
      !!selected &&
      (!!selected.text || !!lyrics) &&
      selected.text.length <= 2000 &&
      selected.start !== undefined &&
      selected.end !== undefined &&
      connected &&
      !removed;
    const mergeCaret = useRef<{ node: HTMLElement; offset: number } | null>(
      null,
    );
    useLayoutEffect(() => {
      const caret = mergeCaret.current;
      mergeCaret.current = null;
      const node = caret?.node.firstChild;
      if (
        caret &&
        node?.nodeType === Node.TEXT_NODE &&
        caret.node === document.activeElement
      )
        window
          .getSelection()
          ?.collapse(
            node,
            Math.min(caret.offset, node.textContent?.length ?? 0),
          );
    }, [lyrics]);
    const canMerge =
      lyricEditable &&
      (!!lyrics?.prefix ||
        (!!selected?.start &&
          slides.some(
            (s) =>
              s.end === selected.start! - 1 && s.section === selected.section,
          ) &&
          (previewLines ?? base.lines)[selected.start]?.boundary));
    function draftLyrics(
      text: string,
      merge = lyrics?.merge ?? false,
      enter = false,
    ) {
      if (
        !lyricEditable ||
        selected?.start === undefined ||
        selected.end === undefined
      )
        return;
      if (!lyricSession.current) {
        const session = new LyricSession(
          base,
          () => {
            if (!storeRef.current)
              throw new Error(tr("Songs access is required to edit lyrics."));
            const store = storeRef.current;
            return {
              save: (source, chart) =>
                orderedWrite(() => store.save(source, chart)),
              load: (source) =>
                originalChart.current?.base === source
                  ? originalChart.current.value
                  : store.load(source),
            };
          },
          tr(
            "This change could affect ChordPro notation or a section boundary. Edit the chart in Songs.",
          ),
          setLyricStatus,
        );
        lyricSession.current = session;
        void session
          .load()
          .then(() => {
            if (lyricSession.current === session) refreshLyrics((n) => n + 1);
          })
          .catch(() => {
            /* The writer reports read errors on save. */
          });
      }
      const current = historyRef.current.current;
      const previous = current.document.lyrics;
      const next: LyricDraft =
        current.editingLyrics && previous
          ? { ...previous, text, merge }
          : {
              text,
              merge,
              section: selected.section,
              start: selected.start,
              end: selected.end,
              anchor: previous
                ? (lyricSession.current.chart(previous) ?? undefined)
                : undefined,
            };
      const input = updateLyricInput(
        next,
        current.editingLyrics && previous ? previous.text : selected.text,
        enter,
      );
      commit({
        ...current,
        editingLyrics: true,
        document: { ...current.document, lyrics: input },
      });
    }
    async function flushStyles() {
      return (
        (await writer.flush()) &&
        ((await audioWriter?.flush()) ?? true) &&
        ((await outputThemeWriter?.flush()) ?? true)
      );
    }
    async function flushAll() {
      if (drop) return false;
      return (
        ((await lyricSession.current?.writer.flush()) ?? true) && flushStyles()
      );
    }
    useImperativeHandle(
      ref,
      () => ({
        flush: flushAll,
        hasChanges: () =>
          !!drop ||
          !!(
            lyricSession.current?.writer.pending ||
            lyricSession.current?.writer.writing
          ) ||
          writer.pending ||
          writer.writing ||
          !!(audioWriter?.pending || audioWriter?.writing) ||
          !!(outputThemeWriter?.pending || outputThemeWriter?.writing),
      }),
      [writer, audioWriter, outputThemeWriter, lyrics, drop],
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
          lyricSession.current?.writer.pending ||
          lyricSession.current?.writer.writing ||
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
    }, [writer, audioWriter, outputThemeWriter, lyrics]);
    useEffect(() => {
      const list = slideList.current;
      const tile = selectedRef.current;
      if (!list || !tile || marquee.active.current) return;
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
        (item.sourceHash !== base.sourceHash &&
          !lyricSession.current?.writer.writing &&
          !lyricSession.current?.accepts(item.sourceHash)) ||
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
      lyricStatus.state,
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
      if (lyricStatus.state === "error")
        await lyricSession.current?.writer.retry();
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
      if (mutable && previous.slides.length !== next.slides.length)
        motion.capture();
      historyRef.current = updated;
      setHistory(updated);
      if (JSON.stringify(previous.lyrics) !== JSON.stringify(next.lyrics))
        lyricSession.current?.change(next.lyrics ?? null);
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
      if (lyrics && id === selected?.id && !lyrics.text.trim()) return;
      if (lyrics && !previewSlides) {
        void flushAll().then((ok) => {
          if (ok && historyRef.current.current.document.lyrics === lyrics)
            selectTile(id);
        });
        return;
      }
      selectTile(id);
    }
    function clearGroup() {
      const current = historyRef.current.current;
      if (current.selection) setSelection(clearSlideGroup(current));
    }
    function selectTile(id: string) {
      setSelection(selectGroup(historyRef.current.current, [id]));
    }
    function setSelection(current: EditorFrame) {
      const updated = { ...historyRef.current, current };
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
      const targets = selectionFor(frame, slide.id);
      const actions: PopoverAction[] = [];
      if (mutable)
        actions.push(
          {
            id: "duplicate",
            label: tr("Duplicate"),
            icon: "copy",
            disabled: slides.length + targets.length > maxCustomSlides,
            choose: () =>
              commit(
                duplicateSlide(
                  base,
                  historyRef.current.current,
                  slide.id,
                  newSlideId,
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
          disabled: targets.length > 1,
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
                  toggleSlideAudioCue(audioDraft, audioItem, action, slide.id),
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
                    audioDraft,
                    audioItem,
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
      const nextSlides =
        (current.document.lyrics &&
          lyricSession.current?.preview(current.document.lyrics, next)) ||
        frameSlides(base, {
          ...current.document,
          style: next,
        });
      commit({
        ...current,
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
      lyricSession.current?.writer.dispose();
      lyricSession.current = null;

      setLyricStatus({ state: "saved" });
      const current = structuredClone(item);
      const next = makeWriter(current);
      setBase(current);
      const fresh = initialFrame(current, selected?.id);

      setHistory({ current: fresh, past: [] });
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
        if (globalSettingsApp(location.pathname) || event.isComposing) return;
        const target =
          event.target instanceof HTMLElement ? event.target : null;
        const typing =
          !!target?.closest("dialog,input,textarea,select,[role=textbox]") ||
          !!target?.isContentEditable;
        if (
          target?.closest("[popover]:popover-open") ||
          mediaPicker ||
          scripturePicker ||
          addMenu ||
          event.defaultPrevented ||
          event.repeat ||
          dragging
        )
          return;
        if (
          mutable &&
          !typing &&
          !event.altKey &&
          !event.shiftKey &&
          !marquee.active.current
        ) {
          if (clipboard && (event.ctrlKey || event.metaKey) && !removed) {
            const key = event.key.toLowerCase();
            const current = historyRef.current.current;
            if ((key === "c" || key === "x") && current.selected) {
              event.preventDefault();
              clipboard.current = copySlides(current, current.selected);
              if (key === "x") remove(current.selected);
              return;
            }
            if (key === "v" && clipboard.current.length) {
              event.preventDefault();
              const next = pasteSlides(
                base,
                current,
                clipboard.current,
                newSlideId,
              );
              setPasteFull(next === current);
              if (next !== current) commit(next);
              return;
            }
          }
          if (
            (event.ctrlKey || event.metaKey) &&
            event.key.toLowerCase() === "a"
          ) {
            event.preventDefault();
            setSelection(selectAllSlides(historyRef.current.current));
            return;
          }
          if (
            event.key === "Escape" &&
            historyRef.current.current.selection &&
            !document.querySelector(":popover-open")
          ) {
            event.preventDefault();
            clearGroup();
            return;
          }
        }
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "z" &&
          !event.shiftKey &&
          (!typing ||
            (target?.isContentEditable &&
              target.closest(".editor-preview") &&
              lyricEditable))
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
      lyrics,
      clipboard,
      removed,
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
            </div>
          </details>
        )}
      </section>
    );
    const slidePicker = mediaPicker === "slide" && (
      <MediaPicker
        cachedMedia={cachedMedia}
        multiple
        drop={drop}
        maxSelection={maxCustomSlides - frame.document.slides.length}
        token={mediaToken}
        close={() => {
          setDrop(undefined);
          setMediaPicker(null);
        }}
        choose={(media) => {
          add(media);
          setDrop(undefined);
          setMediaPicker(null);
        }}
      />
    );
    function canDropMedia(event: React.DragEvent<HTMLElement>) {
      return (
        mutable &&
        !!service &&
        !removed &&
        !mediaPicker &&
        !scripturePicker &&
        event.target instanceof Node &&
        !!slideList.current?.contains(event.target) &&
        !event.currentTarget.querySelector("dialog[open]")
      );
    }
    return (
      <section
        className="visual-slide-editor"
        aria-label={tr("Slide editor")}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          const allowed = canDropMedia(event);
          event.dataTransfer.dropEffect = allowed ? "copy" : "none";
          setDraggingFiles(allowed);
        }}
        onDragLeave={(event) => {
          if (!(
            event.relatedTarget instanceof Node &&
            slideList.current?.contains(event.relatedTarget)
          ))
            setDraggingFiles(false);
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          event.stopPropagation();
          setDraggingFiles(false);
          const files = Array.from(event.dataTransfer.files);
          if (!service || !files.length || !canDropMedia(event)) return;
          setAddMenu(false);
          setDrop({ files, service });
          setMediaPicker("slide");
        }}
      >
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
        <ModalPresence>{!drop && slidePicker}</ModalPresence>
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
              disabled={!!drop || removeDisabled}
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
          {done && (
            <button
              disabled={!!drop}
              onClick={() => done(Math.max(0, slides.indexOf(selected)))}
            >
              {tr("Done editing")}
            </button>
          )}
        </div>
        {pasteFull && (
          <div className="editor-save-error" role="alert">
            {tr(
              "Not enough room to paste these slides. Each item can have up to {v0} slides.",
              { v0: maxCustomSlides },
            )}
          </div>
        )}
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
                  lyricSession.current?.writer.writing ||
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
                      [
                        JSON.stringify(
                          draft
                            ? {
                                slides: payload(base, frame.document),
                                lyrics: {
                                  ...draft,
                                  arrangementId: base.arrangementId,
                                },
                              }
                            : payload(base, frame.document),
                          null,
                          2,
                        ),
                      ],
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
          <div
            className="editor-preview"
            onKeyDownCapture={(e) => {
              if (
                !canMerge ||
                e.key !== "Backspace" ||
                (lyrics?.merge && !lyrics.prefix) ||
                e.nativeEvent.isComposing
              )
                return;
              const target = e.target as HTMLElement;
              const selection = window.getSelection();
              if (
                !target.isContentEditable ||
                !selection?.isCollapsed ||
                !selection.rangeCount
              )
                return;
              const range = selection.getRangeAt(0).cloneRange();
              if (!target.contains(range.startContainer)) return;
              range.setStart(target, 0);
              if (range.toString()) return;
              e.preventDefault();
              if (lyrics?.prefix) {
                // The previous slide is part of this same draft, not the
                // preceding source span in the original chart.
                const previous = lyrics.prefix.slice(0, -2);
                const start = previous.lastIndexOf("\n\n");
                const prefix =
                  start < 0 ? undefined : previous.slice(0, start + 2);
                const before = previous.slice(prefix?.length ?? 0);
                const text =
                  before + (lyrics.text.trim() ? "\n" + lyrics.text : "");
                mergeCaret.current = {
                  node: target,
                  offset: text.length - lyrics.text.trimStart().length,
                };
                const current = historyRef.current.current;
                commit({
                  ...current,
                  document: {
                    ...current.document,
                    lyrics: { ...lyrics, prefix, text },
                  },
                });
              } else draftLyrics(lyrics?.text ?? selected!.text, true);
            }}
          >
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
                cueKey={lyrics ? "lyrics:" + lyrics.start : selected.id}
                text={
                  selectedCountdown
                    ? countdownText(
                        selectedCountdown.mode === "duration"
                          ? selectedCountdown.seconds * 1000
                          : null,
                        0,
                      )
                    : (lyrics?.text ?? selected.text)
                }
                style={frame.document.style}
                playMedia
                mutedMedia
                label={tr("Editing slide preview")}
                editable={
                  (mutable || lyricEditable) &&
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
                onChange={(text, enter) => {
                  if (lyricEditable) return draftLyrics(text, undefined, enter);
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
          {draggingFiles && (
            <div className="editor-file-drop">
              <AppIcon name="upload" />
              {tr("Drop files here")}
            </div>
          )}
          <div
            className="editor-slide-list"
            ref={slideList}
            tabIndex={-1}
            onPointerDown={mutable ? marquee.start : undefined}
            role="region"
            aria-label={tr("Slides")}
          >
            {mutable && (
              <div
                className="slide-marquee"
                ref={marquee.overlay}
                aria-hidden="true"
              />
            )}
            {sidebar &&
              createPortal(
                <>
                  {!themeMode && saveAudioActions && (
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
                modifiers={[motion.restrictToList]}
                autoScroll={{
                  // Use the bounded card so a pointer far outside the list
                  // cannot accelerate scrolling past the intended row.
                  activator: AutoScrollActivator.DraggableRect,
                  threshold: { x: 0.01, y: 0.1 },
                  canScroll: (element) => element === slideList.current,
                }}
                collisionDetection={(args) => {
                  const last = slides.at(-1);
                  const rect = last && args.droppableRects.get(last.id);
                  if (
                    rect &&
                    args.pointerCoordinates &&
                    pastLastSlide(args.pointerCoordinates, rect)
                  )
                    return [{ id: slideListEnd }];
                  return closestCenter({
                    ...args,
                    droppableContainers: args.droppableContainers.filter(
                      (c) => c.id !== slideListEnd,
                    ),
                  });
                }}
                onDragStart={(event) => {
                  setDragging(true);
                  if (
                    !historyRef.current.current.selection?.includes(
                      String(event.active.id),
                    )
                  )
                    select(String(event.active.id));
                }}
                onDragCancel={finishDrag}
                onDragEnd={(event) => {
                  finishDrag();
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
                  items={[...slides.map((s) => s.id), slideListEnd]}
                  strategy={
                    frame.selection
                      ? groupSortingStrategy(slides, frame.selection)
                      : (args) =>
                          rectSortingStrategy({
                            ...args,
                            overIndex: Math.min(
                              args.overIndex,
                              slides.length - 1,
                            ),
                          })
                  }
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
                          selected={
                            frame.selection?.includes(slide.id) ??
                            selected?.id === slide.id
                          }
                          dragCount={frame.selection?.length ?? 1}
                          select={(e) =>
                            setSelection(
                              clickSlide(
                                historyRef.current.current,
                                slide.id,
                                e.shiftKey,
                                e.ctrlKey || e.metaKey,
                              ),
                            )
                          }
                          menu={thumbnailMenu(slide, n + 1)}
                          looped={!!loop && n >= loop.first && n <= loop.last}
                          timing={timing?.slides[slide.id]}
                          selectedRef={
                            selected?.id === slide.id ? selectedRef : undefined
                          }
                          audioAction={audioActionOnSlide(audioItem, slide.id)}
                        />
                      ))}
                    />
                    {drop && slidePicker}
                    <EndDropArea
                      onKeyDown={(e) => {
                        if (addMenu && e.key === "Escape") {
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
                        disabled={!!drop || slides.length >= maxCustomSlides}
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
                    </EndDropArea>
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
                        data-no-press-feedback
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
                          {n + 1} · {sectionLabel(slide.section)}
                        </span>
                      </button>
                      {!themeMode &&
                        !slide.id.startsWith("empty-lyric:") &&
                        thumbnailMenu(slide, n + 1)}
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
function EndDropArea(props: React.HTMLAttributes<HTMLDivElement>) {
  const { setNodeRef } = useDroppable({ id: slideListEnd });
  return <div ref={setNodeRef} className="slide-add-menu" {...props} />;
}
function groupSortingStrategy(slides: Slide[], ids: string[]): SortingStrategy {
  return ({ index, activeIndex, overIndex, rects }) => {
    const from = slides[activeIndex],
      to = overIndex === slides.length ? slideListEnd : slides[overIndex]?.id;
    if (!from || !to) return null;
    // Gather the other selected cards at the grab point. Pointer movement
    // is applied separately so the gathering transition never lags the cursor.
    const depth = ids.indexOf(slides[index].id);
    if (depth >= 0) {
      const card = rects[index],
        grabbed = rects[activeIndex];
      if (!card || !grabbed) return null;
      const offset = Math.min(3, depth + 1) * 4;
      return {
        x: grabbed.left - card.left + offset,
        y: grabbed.top - card.top + offset,
        scaleX: 1,
        scaleY: 1,
      };
    }
    const order = reordered(slides, ids, from.id, to);
    const before = rects[index],
      after = rects[order.indexOf(slides[index])];
    if (!before || !after) return null;
    return {
      x: after.left - before.left,
      y: after.top - before.top,
      scaleX: 1,
      scaleY: 1,
    };
  };
}
function SortableSlide({
  slide,
  number,
  style,
  selected,
  dragCount,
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
  dragCount: number;
  select: (event: React.MouseEvent) => void;
  menu: ReactNode;
  selectedRef?: RefObject<HTMLButtonElement | null>;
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
    node,
    isSorting,
  } = useSortable({
    id: slide.id,
    data: { groupSize: dragCount },
    // useSlideMotion animates from the last painted drag position.
    animateLayoutChanges: () => false,
    transition: { duration: 190, easing: "ease-out" },
  });
  const inStack = dragCount > 1 && isSorting && selected;
  useLayoutEffect(() => {
    if (!isDragging || dragCount < 2) return;
    const grid = node.current?.closest<HTMLElement>(".edit-slide-grid");
    grid?.style.setProperty(
      "--stack-move",
      (transform?.x ?? 0) + "px " + (transform?.y ?? 0) + "px",
    );
  }, [node, isDragging, dragCount, transform]);
  const countdown = timing?.countdown;
  return (
    <div
      ref={setNodeRef}
      data-slide-id={slide.id}
      onClickCapture={(event) => {
        if (
          !selected &&
          event.target instanceof Element &&
          event.target.closest(".slide-thumbnail-menu")
        )
          select(event);
      }}
      data-stacked={inStack && !isDragging ? true : undefined}
      data-drag-count={isDragging && dragCount > 1 ? dragCount : undefined}
      className={`editor-slide-card ${isDragging ? "dragging" : ""}`}
      style={{
        // The end drop target is the smaller Add control. Follow its position
        // without scaling the dragged thumbnail to the target's dimensions.
        transform: isDragging
          ? CSS.Translate.toString(transform)
          : CSS.Transform.toString(transform),
        transition,
      }}
    >
      <button
        data-no-press-feedback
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
