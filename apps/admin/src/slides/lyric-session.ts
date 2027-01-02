import {
  lyricLines,
  lyricSlides,
  type DeckItem,
  type SlideStyle,
} from "@church/slides-model";
import { AutoSave, type SaveStatus } from "./autosave";
import { editLyrics } from "./lyric-edit";

export type LyricDraft = {
  text: string;
  // Text before the active slide, still anchored to the same original span.
  prefix?: string;
  section?: string;
  merge: boolean;
  start: number;
  end: number;
  // Keep this span tied to the chart as it was when typing began.
  // A split can change every subsequent line index before the next keystroke.
  anchor?: string;
};
export function updateLyricInput(
  draft: LyricDraft,
  previous: string,
  enter: boolean,
): LyricDraft {
  if (!enter) return draft;
  const gap = /\n{2,}/.exec(draft.text);
  if (!gap || !draft.text.slice(0, gap.index).trim()) return draft;
  // Some plaintext editors include an extra trailing newline for the caret
  // on the first Enter. Require an existing line break at the split.
  if (previous[gap.index] !== "\n") return draft;
  return {
    ...draft,
    prefix: (draft.prefix ?? "") + draft.text.slice(0, gap.index) + "\n\n",
    text: draft.text.slice(gap.index + gap[0].length),
  };
}

export function activeLyricLine(draft: LyricDraft) {
  return (
    draft.start +
    (draft.prefix?.split("\n").filter((s) => s.trim()).length ?? 0)
  );
}

export function lyricEditorSlides(
  slides: ReturnType<typeof lyricSlides>,
  draft?: LyricDraft,
) {
  if (!draft || draft.text.trim()) return slides;
  const start = activeLyricLine(draft);
  // A blank editing slot is never written into the projected song.
  const index = slides.findIndex((s) => s.end >= start);
  if (
    index >= 0 &&
    !slides[index].text &&
    slides[index].start === start &&
    !draft.prefix
  )
    return slides;
  const result = slides.slice();
  result.splice(index < 0 ? result.length : index, 0, {
    id: "empty-lyric:" + start,
    start,
    end: start,
    text: "",
    section: draft.section ?? "Lyrics",
  });
  return result;
}

export type LyricStore = {
  load: (source: DeckItem) => Promise<string>;
  save: (source: DeckItem, chart: string) => Promise<DeckItem>;
};

// A single writer follows the arrangement through selection changes and undo.
// null is the original chart, including the exact whitespace and chord positions.
export class LyricSession {
  readonly writer: AutoSave<LyricDraft | null>;
  current: DeckItem;
  private original?: string;
  private loading?: Promise<string>;
  private invalid = false;
  private accepted = new Set<string>();
  constructor(
    source: DeckItem,
    private store: () => LyricStore,
    private invalidMessage: string,
    status: (state: SaveStatus) => void,
  ) {
    this.current = source;
    this.accepted.add(source.sourceHash);
    this.writer = new AutoSave<LyricDraft | null>(
      0,
      null,
      async (draft, revision) => {
        await this.load();
        const chart = this.chart(draft);
        if (chart == null) {
          this.invalid = true;
          throw new Error(this.invalidMessage);
        }
        this.current = await this.store().save(this.current, chart);
        this.accepted.add(this.current.sourceHash);
        return { revision: revision + 1 };
      },
      status,
    );
  }
  load() {
    return (this.loading ??= this.store()
      .load(this.current)
      .then((chart) => (this.original = chart))
      .catch((error) => {
        this.loading = undefined;
        throw error;
      }));
  }
  chart(draft: LyricDraft | null) {
    if (!draft) return this.original;
    const original = draft.anchor ?? this.original;
    return (
      original &&
      editLyrics(
        original,
        draft.start,
        draft.end,
        (draft.prefix ?? "") + draft.text,
        draft.merge,
      )
    );
  }
  lines(draft: LyricDraft) {
    const chart = this.chart(draft);
    return chart != null ? lyricLines(chart).lines : undefined;
  }
  preview(draft: LyricDraft, style: SlideStyle) {
    const lines = this.lines(draft);
    return lines ? lyricSlides(lines, style) : undefined;
  }
  accepts(hash: string) {
    return this.accepted.has(hash);
  }
  change(draft: LyricDraft | null) {
    this.writer.change(draft);
    if (this.invalid) {
      this.invalid = false;
      void this.writer.retry();
    }
  }
}
