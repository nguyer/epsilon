import { scriptureRangeLabel } from "./scripture-reference";

export type ScriptureSlide = { text: string; reference: string };

const superscriptDigits = "⁰¹²³⁴⁵⁶⁷⁸⁹";

function verseNumberPrefix(number: number) {
  return (
    String(number).replace(
      /[0-9]/g,
      (digit) => superscriptDigits[Number(digit)],
    ) + "\u202f"
  );
}

type Verse = { chapter?: number; number: number; text: string };
type PassagePart = Verse & { prefix: string };
type WrapPassage = (
  text: string,
  widthScale: number,
  prefix: string,
) => string[];

const smartWidthScale = 1 / 0.9;
const quotationPairs = new Map([
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["‘", "’"],
  ["«", "»"],
  ["‹", "›"],
  ["„", "“"],
  ["「", "」"],
  ["『", "』"],
]);
const closingQuotes = /[”»›」』]/u;
const wordCharacter = /[\p{L}\p{M}\p{N}]/u;

function passageParts(verse: PassagePart, sentences: Intl.Segmenter) {
  const { text } = verse;
  const boundaries = new Set([text.length]);
  for (const { index, segment } of sentences.segment(text)) {
    boundaries.add(index + segment.length);
  }
  const openQuotes: string[] = [];
  for (const match of text.matchAll(/[;；"'“”‘’«»‹›„「」『』]/gu)) {
    const index = match.index;
    const mark = match[0];
    const followsWord = wordCharacter.test(text[index - 1] ?? "");
    if (
      (mark === "'" || mark === "’") &&
      followsWord &&
      wordCharacter.test(text[index + 1] ?? "")
    ) {
      continue;
    }
    const closes = openQuotes.at(-1) === mark;
    if (closes) openQuotes.pop();
    if (closes || closingQuotes.test(mark) || mark === ";" || mark === "；") {
      // Keep neighboring punctuation and closing quotation marks together.
      const tail = /^[.,:;!?…。，：；！？”’»›」』"']*/u.exec(
        text.slice(index + 1),
      )![0];
      boundaries.add(index + 1 + tail.length);
    } else {
      const close = quotationPairs.get(mark);
      if (close && (mark !== "'" || !followsWord)) {
        openQuotes.push(close);
        boundaries.add(index);
      }
    }
  }

  const parts: PassagePart[] = [];
  let start = 0;
  for (const end of [...boundaries].sort((a, b) => a - b)) {
    const part = text.slice(start, end);
    // Spanish continuation paragraphs can begin with a closing guillemet.
    // Never offer a punctuation-only fragment as a separate slide.
    if (!part.trim() || (end < text.length && !wordCharacter.test(part)))
      continue;
    parts.push({
      ...verse,
      text: part,
      prefix: parts.length ? "" : verse.prefix,
    });
    start = end;
  }
  return parts;
}

function smartPages(
  verses: PassagePart[],
  maxLines: number,
  wrap: WrapPassage,
  language: string | undefined,
  hideFirstVerseNumber: boolean,
) {
  const sentences = new Intl.Segmenter(
    language && /^[a-z]{2,3}$/i.test(language) ? language : undefined,
    { granularity: "sentence" },
  );
  const pages: { lines: string[]; first: Verse; last: Verse }[] = [];
  let pending: PassagePart[] = [];
  let lines: string[] = [];

  function flush() {
    if (lines.length) {
      pages.push({ lines, first: pending[0], last: pending.at(-1)! });
    }
    pending = [];
    lines = [];
  }

  function append(part: PassagePart, scale: number) {
    const prior = pending.at(-1);
    const combined =
      prior?.number === part.number && prior.chapter === part.chapter
        ? [...pending.slice(0, -1), { ...prior, text: prior.text + part.text }]
        : [...pending, part];
    const wrapped = combined.flatMap(({ text, prefix }, index) =>
      wrap(text, scale, index === 0 && hideFirstVerseNumber ? "" : prefix),
    );
    if (wrapped.length > maxLines) return false;
    pending = combined;
    lines = wrapped;
    return true;
  }

  for (const verse of verses) {
    if (!verse.text.trim() || append(verse, 1)) continue;
    const openingPrefix = hideFirstVerseNumber ? "" : verse.prefix;
    // Prefer moving a whole verse at its normal size to shrinking a full slide.
    if (
      pending.length &&
      wrap(verse.text, 1, openingPrefix).length <= maxLines
    ) {
      flush();
      append(verse, 1);
      continue;
    }
    if (append(verse, smartWidthScale)) continue;
    if (wrap(verse.text, smartWidthScale, openingPrefix).length <= maxLines) {
      flush();
      append(verse, smartWidthScale);
      continue;
    }

    for (const part of passageParts(verse, sentences)) {
      if (append(part, 1) || append(part, smartWidthScale)) continue;
      flush();
      if (append(part, 1) || append(part, smartWidthScale)) continue;
      // A long sentence or quotation can exceed the target by itself.
      // Keep it intact on its own slide and let the renderer fit the text.
      pending = [part];
      lines = wrap(
        part.text,
        smartWidthScale,
        hideFirstVerseNumber ? "" : part.prefix,
      );
      flush();
    }
  }
  flush();
  return pages;
}

export function scriptureSlides(
  verses: Verse[],
  passage: string,
  translation: string | undefined,
  maxLines: number,
  oneVerse: boolean,
  wrap: WrapPassage,
  {
    showVerseNumbers = false,
    hideFirstVerseNumber = true,
    smartBoundaries = false,
    language,
  }: {
    showVerseNumbers?: boolean;
    hideFirstVerseNumber?: boolean;
    smartBoundaries?: boolean;
    language?: string;
  } = {},
): ScriptureSlide[] {
  function slide(lines: string[], first: Verse, last: Verse): ScriptureSlide {
    const reference =
      first.chapter === undefined
        ? `${passage}:${first.number}${first.number === last.number ? "" : `–${last.number}`}`
        : `${passage} ${scriptureRangeLabel(first.chapter, first.number, last.chapter ?? first.chapter, last.number)}`;
    return {
      text: lines.join("\n"),
      reference: (reference + (translation ? ` · ${translation}` : "")).slice(
        0,
        250,
      ),
    };
  }

  const parts = verses.map((verse) => ({
    ...verse,
    prefix: showVerseNumbers ? verseNumberPrefix(verse.number) : "",
  }));
  if (smartBoundaries && !oneVerse) {
    return smartPages(
      parts,
      maxLines,
      wrap,
      language,
      hideFirstVerseNumber,
    ).map(({ lines, first, last }) => slide(lines, first, last));
  }
  const result: ScriptureSlide[] = [];
  let lines: string[] = [];
  let first: Verse | undefined, last: Verse | undefined;
  function flush() {
    if (!first || !last || !lines.length) return;
    result.push(slide(lines, first, last));
    lines = [];
  }
  for (const verse of parts) {
    if (lines.length === maxLines) flush();
    const prefix = hideFirstVerseNumber && !lines.length ? "" : verse.prefix;
    let wrapped = wrap(verse.text, 1, prefix);
    if (oneVerse) {
      // Fit an oversized verse at a smaller type size while keeping it together.
      let scale = 1;
      while (wrapped.length > maxLines && scale < 32) {
        scale *= 1.25;
        wrapped = wrap(verse.text, scale, prefix);
      }
      if (wrapped.length > maxLines) wrapped = [prefix + verse.text];
    }
    for (const line of wrapped) {
      if (lines.length === maxLines) flush();
      if (!lines.length) first = verse;
      last = verse;
      lines.push(line);
    }
    if (oneVerse) flush();
  }
  flush();
  return result;
}
