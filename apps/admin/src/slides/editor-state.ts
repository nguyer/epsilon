import type { LyricDraft } from "./lyric-session";
import {
  audioActionsFor,
  customInput,
  styleInput,
  lyricSlides,
  type ThemeBinding,
  type OutputThemeOverrides,
  type SlideAudio,
  type SlideAudioActions,
  type SlideTiming,
  maxCustomSlides,
  type DeckItem,
  type Slide,
  type CustomSlides,
  type SlideStyle,
} from "@church/slides-model";
export type EditorDocument = {
  lyrics?: LyricDraft;
  audio?: SlideAudio;
  audioActions?: SlideAudioActions;
  theme?: ThemeBinding;
  outputThemeOverrides?: OutputThemeOverrides;
  style: SlideStyle;
  slides: CustomSlides["slides"];
};
export type EditorFrame = {
  editingLyrics?: boolean;
  document: EditorDocument;
  selected: string | null;
  selection?: string[];
  anchor?: string;
};
export type History = { current: EditorFrame; past: EditorFrame[] };
export function initialFrame(
  item: DeckItem,
  initialSlideId?: string,
): EditorFrame {
  const custom =
    item.kind === "song"
      ? { slides: [], style: item.style }
      : customInput.parse(
          item.record.data ?? { slides: [], style: item.style },
        );
  return {
    document: structuredClone({
      style: item.style,
      slides: custom.slides,
      audioActions: audioActionsFor(item),
      ...(item.outputThemeOverrides && {
        outputThemeOverrides: item.outputThemeOverrides,
      }),
      ...("audio" in custom && custom.audio ? { audio: custom.audio } : {}),
      ...(item.theme ? { theme: item.theme } : {}),
    }),
    selected:
      item.slides.find((slide) => slide.id === initialSlideId)?.id ??
      item.slides[0]?.id ??
      null,
  };
}
export function frameSlides(item: DeckItem, document: EditorDocument): Slide[] {
  return item.kind === "song"
    ? lyricSlides(item.lines, document.style)
    : document.slides.map((s) => ({ ...s, section: "" }));
}
export function recordChange(history: History, frame: EditorFrame): History {
  if (
    JSON.stringify(history.current.document) === JSON.stringify(frame.document)
  )
    return { ...history, current: frame };
  return {
    current: structuredClone(frame),
    past: [...history.past.slice(-99), structuredClone(history.current)],
  };
}
export function undoChange(history: History): History {
  return history.past.length
    ? { current: history.past.at(-1)!, past: history.past.slice(0, -1) }
    : history;
}
// Selection belongs to the editor history, never to a saved slide document.
export function selectionFor(frame: EditorFrame, id: string) {
  return frame.selection?.includes(id) ? frame.selection : [id];
}
export function selectGroup(
  frame: EditorFrame,
  ids: string[],
  primary = ids[0],
  anchor = primary,
): EditorFrame {
  if (!ids.length) return frame;
  return {
    ...frame,
    selected: primary,
    selection: ids.length > 1 ? ids : undefined,
    anchor,
    editingLyrics: false,
  };
}
export function selectAllSlides(frame: EditorFrame) {
  const ids = frame.document.slides.map((s) => s.id);
  return selectGroup(frame, ids, frame.selected ?? ids[0]);
}
export function clearSlideGroup(frame: EditorFrame) {
  return frame.selection && frame.selected
    ? selectGroup(frame, [frame.selected])
    : frame;
}
export function clickSlide(
  frame: EditorFrame,
  id: string,
  extend: boolean,
  toggle: boolean,
) {
  const order = frame.document.slides.map((s) => s.id);
  const anchor = frame.anchor ?? frame.selected;
  const current = new Set(
    frame.selection ?? (frame.selected ? [frame.selected] : []),
  );
  if (extend && anchor && order.includes(anchor)) {
    const a = order.indexOf(anchor),
      b = order.indexOf(id);
    const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
    return selectGroup(
      frame,
      toggle
        ? order.filter((key) => current.has(key) || range.includes(key))
        : range,
      id,
      anchor,
    );
  }
  if (toggle) {
    if (current.has(id)) current.delete(id);
    else current.add(id);
    const ids = order.filter((key) => current.has(key));
    return selectGroup(frame, ids, current.has(id) ? id : ids.at(-1));
  }
  return selectGroup(frame, [id]);
}
export function removeSlide(
  item: DeckItem,
  frame: EditorFrame,
  id: string,
): EditorFrame {
  if (item.kind === "song") return frame;
  const ids = new Set(selectionFor(frame, id));
  const index = frame.document.slides.findIndex((s) => ids.has(s.id));
  if (index < 0) return frame;
  const slides = frame.document.slides.filter((s) => !ids.has(s.id));
  const actions =
    frame.document.audioActions && structuredClone(frame.document.audioActions);
  if (actions?.startSlideId && ids.has(actions.startSlideId))
    delete actions.startSlideId;
  if (actions?.stopSlideId && ids.has(actions.stopSlideId))
    delete actions.stopSlideId;
  if (actions?.timing) {
    for (const key of ids) delete actions.timing.slides[key];
    const loop = actions.timing.loop;
    if (loop && (ids.has(loop.first) || ids.has(loop.last)))
      delete actions.timing.loop;
  }
  return {
    document: { ...frame.document, slides, audioActions: actions },
    selected:
      frame.selected && ids.has(frame.selected)
        ? (slides[Math.min(index, slides.length - 1)]?.id ?? null)
        : frame.selected,
  };
}
// Carry only slide-local data. Playlists, audio cues and loop endpoints
// belong to the source service item.
export type SlideClipboard = {
  slide: CustomSlides["slides"][number];
  timing?: SlideTiming;
}[];
export function copySlides(frame: EditorFrame, id: string): SlideClipboard {
  const ids = selectionFor(frame, id);
  return structuredClone(
    frame.document.slides
      .filter((s) => ids.includes(s.id))
      .map((slide) => ({
        slide,
        timing: frame.document.audioActions?.timing?.slides[slide.id],
      })),
  );
}
export function pasteSlides(
  item: DeckItem,
  frame: EditorFrame,
  clipboard: SlideClipboard,
  newId: () => string,
  after = frame.selected,
): EditorFrame {
  const slides = [...frame.document.slides];
  if (
    item.kind === "song" ||
    !clipboard.length ||
    slides.length + clipboard.length > maxCustomSlides
  )
    return frame;
  const targets = after ? selectionFor(frame, after) : [];
  const index = slides.reduce(
    (last, s, i) => (targets.includes(s.id) ? i : last),
    -1,
  );
  const audioActions =
    frame.document.audioActions && structuredClone(frame.document.audioActions);
  const copies = structuredClone(clipboard).map(({ slide, timing }) => {
    const id = newId();
    if (timing && audioActions) {
      audioActions.timing ??= { slides: {} };
      audioActions.timing.slides[id] = timing;
    }
    return { ...slide, id };
  });
  slides.splice(index < 0 ? slides.length : index + 1, 0, ...copies);
  return selectGroup(
    { ...frame, document: { ...frame.document, slides, audioActions } },
    copies.map((s) => s.id),
  );
}
export function duplicateSlide(
  item: DeckItem,
  frame: EditorFrame,
  id: string,
  newId: string | (() => string),
): EditorFrame {
  const clipboard = copySlides(frame, id);
  if (typeof newId === "string" && clipboard.length > 1) return frame;
  return pasteSlides(
    item,
    frame,
    clipboard,
    typeof newId === "string" ? () => newId : newId,
    id,
  );
}
export function toggleSlideAudioCue(
  draft: SlideAudioActions,
  item: DeckItem,
  action: "start" | "stop",
  slideId: string,
): SlideAudioActions {
  const song = item.kind === "song";
  const next = { ...draft };
  if (song && draft.sourceHash !== item.sourceHash) {
    delete next.startSlideId;
    delete next.stopSlideId;
    delete next.timing;
    next.sourceHash = item.sourceHash;
  }
  const key = action === "start" ? "startSlideId" : "stopSlideId";
  const otherKey = action === "start" ? "stopSlideId" : "startSlideId";
  if (next[key] === slideId) delete next[key];
  else {
    next[key] = slideId;
    if (next[otherKey] === slideId) delete next[otherKey];
  }
  return next;
}
export function setSlideLoopBoundary(
  draft: SlideAudioActions,
  item: DeckItem,
  slides: Slide[],
  boundary: "first" | "last",
  id: string,
): SlideAudioActions {
  const index = slides.findIndex((slide) => slide.id === id);
  if (index < 0) return draft;
  const stale = item.kind === "song" && draft.sourceHash !== item.sourceHash;
  const timing = stale ? undefined : draft.timing;
  const previous = timing?.loop;
  const first =
    slides.find(({ id }) => id === previous?.first)?.id ?? slides[0].id;
  const last =
    slides.find(({ id }) => id === previous?.last)?.id ?? slides.at(-1)!.id;
  const loop =
    previous?.[boundary] === id
      ? undefined
      : {
          first:
            boundary === "first" ||
            slides.findIndex((slide) => slide.id === first) > index
              ? id
              : first,
          last:
            boundary === "last" ||
            slides.findIndex((slide) => slide.id === last) < index
              ? id
              : last,
          seconds: previous?.seconds ?? 5,
        };
  return {
    ...draft,
    ...(stale
      ? {
          startSlideId: undefined,
          stopSlideId: undefined,
          sourceHash: item.sourceHash,
        }
      : {}),
    timing: { slides: timing?.slides ?? {}, loop },
  };
}

export const slideListEnd = "slide-list-end";
export function pastLastSlide(
  pointer: { x: number; y: number },
  last: { top: number; right: number; bottom: number },
) {
  return (
    pointer.y >= last.bottom ||
    (pointer.y >= last.top && pointer.x >= last.right)
  );
}
// Use the same insertion point for the drag preview and the saved order.
export function reordered<T extends { id: string }>(
  slides: T[],
  ids: string[],
  from: string,
  to: string,
) {
  if (ids.includes(to)) return slides;
  const source = slides.findIndex((s) => s.id === from);
  const target =
    to === slideListEnd ? slides.length : slides.findIndex((s) => s.id === to);
  if (source < 0 || target < 0) return slides;
  const group = slides.filter((s) => ids.includes(s.id));
  const rest = slides.filter((s) => !ids.includes(s.id));
  rest.splice(
    to === slideListEnd
      ? rest.length
      : rest.findIndex((s) => s.id === to) + (target > source ? 1 : 0),
    0,
    ...group,
  );
  return rest;
}
export function reorderSlides(
  item: DeckItem,
  frame: EditorFrame,
  from: string,
  to: string,
): EditorFrame {
  if (item.kind === "song") return frame;
  const slides = reordered(
    frame.document.slides,
    selectionFor(frame, from),
    from,
    to,
  );
  if (slides === frame.document.slides) return frame;
  return { ...frame, document: { ...frame.document, slides } };
}
export function payload(item: DeckItem, document: EditorDocument) {
  const {
    audioActions,
    outputThemeOverrides,
    lyrics: _lyrics,
    ...custom
  } = document;
  return item.kind === "song"
    ? document.theme
      ? { style: styleInput.parse(document.style), theme: document.theme }
      : styleInput.parse(document.style)
    : customInput.parse(custom);
}
