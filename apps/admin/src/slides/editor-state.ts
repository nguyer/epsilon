import {
  audioActionsFor,
  customInput,
  styleInput,
  lyricSlides,
  type ThemeBinding,
  type OutputThemeOverrides,
  type SlideAudio,
  type SlideAudioActions,
  maxCustomSlides,
  type DeckItem,
  type Slide,
  type CustomSlides,
  type SlideStyle,
} from "@church/slides-model";
export type EditorDocument = {
  audio?: SlideAudio;
  audioActions?: SlideAudioActions;
  theme?: ThemeBinding;
  outputThemeOverrides?: OutputThemeOverrides;
  style: SlideStyle;
  slides: CustomSlides["slides"];
};
export type EditorFrame = { document: EditorDocument; selected: string | null };
export type History = { current: EditorFrame; past: EditorFrame[] };
export function initialFrame(item: DeckItem): EditorFrame {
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
    selected: item.slides[0]?.id ?? null,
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
export function removeSlide(
  item: DeckItem,
  frame: EditorFrame,
  id: string,
): EditorFrame {
  if (item.kind === "song") return frame;
  const index = frame.document.slides.findIndex((s) => s.id === id);
  if (index < 0) return frame;
  const slides = frame.document.slides.filter((s) => s.id !== id);
  const audioActions = frame.document.audioActions;
  const actions = audioActions && { ...audioActions };
  if (actions?.startSlideId === id) delete actions.startSlideId;
  if (actions?.stopSlideId === id) delete actions.stopSlideId;
  if (actions?.timing) {
    const timing = { ...actions.timing, slides: { ...actions.timing.slides } };
    delete timing.slides[id];
    if (timing.loop?.first === id || timing.loop?.last === id)
      delete timing.loop;
    actions.timing = timing;
  }
  return {
    document: { ...frame.document, slides, audioActions: actions },
    selected:
      frame.selected === id
        ? (slides[Math.min(index, slides.length - 1)]?.id ?? null)
        : frame.selected,
  };
}
export function duplicateSlide(
  item: DeckItem,
  frame: EditorFrame,
  id: string,
  newId: string,
): EditorFrame {
  if (item.kind === "song" || frame.document.slides.length >= maxCustomSlides)
    return frame;
  const index = frame.document.slides.findIndex((slide) => slide.id === id);
  if (index < 0) return frame;
  const slides = [...frame.document.slides];
  slides.splice(index + 1, 0, { ...slides[index], id: newId });
  const audioActions = frame.document.audioActions;
  const timing = audioActions?.timing;
  const cue = timing?.slides[id];
  return {
    document: {
      ...frame.document,
      slides,
      ...(audioActions && timing && cue
        ? {
            audioActions: {
              ...audioActions,
              timing: { ...timing, slides: { ...timing.slides, [newId]: cue } },
            },
          }
        : {}),
    },
    selected: newId,
  };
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

export function reorderSlides(
  item: DeckItem,
  frame: EditorFrame,
  from: string,
  to: string,
): EditorFrame {
  if (item.kind === "song" || from === to) return frame;
  const slides = [...frame.document.slides],
    source = slides.findIndex((s) => s.id === from),
    target = slides.findIndex((s) => s.id === to);
  if (source < 0 || target < 0) return frame;
  const [slide] = slides.splice(source, 1);
  slides.splice(target, 0, slide);
  return { ...frame, document: { ...frame.document, slides } };
}
export function payload(item: DeckItem, document: EditorDocument) {
  const { audioActions, outputThemeOverrides, ...custom } = document;
  return item.kind === "song"
    ? document.theme
      ? { style: styleInput.parse(document.style), theme: document.theme }
      : styleInput.parse(document.style)
    : customInput.parse(custom);
}
