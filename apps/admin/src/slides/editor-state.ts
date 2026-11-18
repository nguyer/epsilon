import {
  customInput,
  styleInput,
  lyricSlides,
  type ThemeBinding,
  type DeckItem,
  type Slide,
  type CustomSlides,
  type SlideStyle,
} from "@church/slides-model";
export type EditorDocument = {
  theme?: ThemeBinding;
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
  return {
    document: { ...frame.document, slides },
    selected:
      frame.selected === id
        ? (slides[Math.min(index, slides.length - 1)]?.id ?? null)
        : frame.selected,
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
  return item.kind === "song"
    ? document.theme
      ? { style: styleInput.parse(document.style), theme: document.theme }
      : styleInput.parse(document.style)
    : customInput.parse(document);
}
