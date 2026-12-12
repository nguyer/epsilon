import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chordLine,
  confidenceRows,
  lyricLines,
  lyricSlides,
  confidenceForSlide,
  confidenceOutput,
  audienceOutput,
  defaultStyle,
  outputInput,
  type DeckItem,
  type OutputState,
} from "@church/slides-model";
import { parseChart } from "../src/musician/chord-chart";
import { elapsedTime } from "../src/slides/Clock";
import {
  confidenceLayout,
  wrapConfidenceRow,
} from "../src/slides/confidence-layout";

test("confidence wraps chord anchors at a consistent size for a given screen", () => {
  assert.deepEqual(
    wrapConfidenceRow(
      confidenceRows(chordLine("[C]We sing [G/B]together")),
      12,
    ),
    [
      { text: "We sing", chords: "C" },
      { text: "together", chords: "G/B" },
    ],
  );
  const output = {
    lines: [
      chordLine("[C]We lift our [G]voices to[Am]gether in [F]praise"),
      chordLine("[C]Light in the [G]morning and [Am]hope for our [F]days"),
    ],
    nextLine: "Sing out with joy, let the whole world hear",
    itemStartedAt: null,
  };
  const layout = confidenceLayout(output, 1280, 720);
  const short = { ...output, lines: [chordLine("[C]Sing")], nextLine: "" };
  const dense = {
    ...output,
    lines: Array.from({ length: 8 }, () => output.lines[0]),
  };
  assert.equal(layout.font, confidenceLayout(short, 1280, 720).font);
  assert.equal(layout.font, confidenceLayout(dense, 1280, 720).font);
  assert.equal(confidenceLayout(short, 640, 360).font, layout.font / 2);
  assert.ok(layout.rows.length > 2);
  for (const row of [...layout.rows, ...layout.next]) {
    assert.ok(
      Math.max(Array.from(row.text).length, Array.from(row.chords).length) *
        layout.font *
        0.61 <=
        1280 * 0.96,
    );
  }
});
test("confidence chords align with visible lyric characters and repeated chorus lines", () => {
  assert.deepEqual(chordLine("[C]Ángel [G/B]canta"), {
    text: "Ángel canta",
    chords: [
      { column: 0, chord: "C" },
      { column: 6, chord: "G/B" },
    ],
  });
  assert.deepEqual(chordLine("  [C]<b>We</b> [F#m7]sing "), {
    text: "We sing",
    chords: [
      { column: 0, chord: "C" },
      { column: 3, chord: "F#m7" },
    ],
  });
  assert.deepEqual(confidenceRows(chordLine("[F#m7]a[G]b")), {
    text: "a -  b",
    chords: "F#m7 G",
  });
  const lines = lyricLines("{soc}\n[C]We [G]sing\n{eoc}\n{chorus}").lines;
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].chords, lines[1].chords);
  assert.equal(lines[1].text, "We sing");
});
test("confidence cue crosses item boundaries and timer resets only when the live item changes", () => {
  const lines = lyricLines("[C]First\n[G]Second").lines;
  const item = {
    id: "song",
    kind: "song",
    lines,
    slides: lyricSlides(lines, { ...defaultStyle, linesPerSlide: 1 }),
  } as DeckItem;
  const next = {
    id: "prayer",
    kind: "other",
    slides: [{ id: "custom", text: "Next service item\nSecond line" }],
  } as DeckItem;
  const previous: OutputState = {
    itemId: null,
    slideId: null,
    text: "",
    style: defaultStyle,
    blank: true,
  };
  const start = "2026-11-17T12:00:00.000Z",
    later = "2026-11-17T12:01:00.000Z";
  const first = confidenceForSlide(
    [item, next],
    "song",
    item.slides[0].id,
    previous,
    start,
  );
  assert.equal(first.nextLine, "Second");
  assert.equal(first.itemStartedAt, start);
  const second = confidenceForSlide(
    [item, { id: "divider", slides: [] } as any, next],
    "song",
    item.slides[1].id,
    { ...previous, itemId: "song", confidence: first },
    later,
  );
  assert.equal(second.nextLine, "Next service item");
  assert.equal(second.itemStartedAt, start);
  const changed = confidenceForSlide(
    [item, next],
    "prayer",
    "custom",
    { ...previous, itemId: "song", confidence: second },
    later,
  );
  assert.equal(changed.itemStartedAt, later);
  assert.deepEqual(changed.lines[0], { text: "Next service item", chords: [] });
  assert.equal(changed.nextLine, "");
});
test("confidence survives audience blackouts, strips from audience payloads, and supports old output records", () => {
  const output: OutputState = {
    itemId: "one",
    slideId: "a",
    text: "Saved words",
    style: defaultStyle,
    blank: true,
    confidence: {
      lines: [{ text: "Saved words", chords: [{ column: 0, chord: "C" }] }],
      nextLine: "Next",
      itemStartedAt: null,
    },
  };
  assert.equal(confidenceOutput(output).lines[0].text, "Saved words");
  assert.equal("confidence" in audienceOutput(output), false);
  assert.equal(audienceOutput(output).blank, true);
  const legacy = audienceOutput(output);
  assert.deepEqual(confidenceOutput(legacy), {
    lines: [{ text: "Saved words", chords: [] }],
    nextLine: "",
    itemStartedAt: null,
  });
});
test("item duration derives from its timestamp rather than accumulating browser timer ticks", () => {
  const start = "2026-11-17T12:00:00Z",
    time = Date.parse(start);
  assert.equal(elapsedTime(start, time + 65000), "01:05");
  assert.equal(elapsedTime(start, time + 3661000), "1:01:01");
  assert.equal(elapsedTime(start, time - 1000), "00:00");
  assert.equal(elapsedTime(null, time), "00:00");
});

test("Spanish headers create sections and instrumental sections project one blank slide with confidence chords", () => {
  const chart =
    "[Verso 1]\n[C]Primera línea\n[Coro]\n[G]Cantamos\n[Pre-coro 2]\n[Am]Preparación\n[Interludio]\n[C] [G/B] [Am] [F]\n\n[Dm] [G]\n[Refrain]\n[F]Otra letra\n[Instrumental]\n| [C] / / / | [F] / / / |";
  const parsed = lyricLines(chart),
    slides = lyricSlides(parsed.lines, { ...defaultStyle, linesPerSlide: 1 });
  assert.deepEqual(
    slides.map((s) => s.section),
    ["Verso 1", "Coro", "Pre-coro 2", "Interludio", "Refrain", "Instrumental"],
  );
  assert.equal(slides[3].text, "");
  assert.equal(slides[5].text, "");
  assert.ok(!parsed.lines.some((l) => l.text.includes("Interludio")));
  assert.deepEqual(parsed.warnings, []);
  const item = {
    id: "song",
    kind: "song",
    lines: parsed.lines,
    slides,
  } as DeckItem;
  const previous = {
    itemId: null,
    slideId: null,
    text: "",
    style: defaultStyle,
    blank: true,
  } as OutputState;
  const cue = confidenceForSlide([item], item.id, slides[2].id, previous);
  assert.equal(cue.nextLine, "");
  assert.deepEqual(
    cue.nextChords?.map((c) => c.chord),
    ["C", "G/B", "Am", "F"],
  );
  const instrumental = confidenceForSlide(
    [item],
    item.id,
    slides[3].id,
    previous,
  );
  assert.equal(instrumental.lines.length, 2);
  assert.ok(instrumental.lines.every((l) => l.text === ""));
  assert.deepEqual(
    instrumental.lines[1].chords.map((c) => c.chord),
    ["Dm", "G"],
  );
  assert.equal(instrumental.nextLine, "Otra letra");
  assert.equal(instrumental.nextChords?.[0].chord, "F");
  const layout = confidenceLayout(cue, 1280, 720);
  assert.ok(layout.next[0].chords.includes("G/B"));
  assert.equal(lyricLines("[Verso]\n[C] [G]\n[C]Letra").lines.length, 1);
});
test("upcoming chords retain Unicode lyric anchors across slides and service items", () => {
  const lines = lyricLines("[Verso]\n[C]Una línea\n[G]Ángel [D/F#]canta").lines,
    item = {
      id: "song",
      kind: "song",
      lines,
      slides: lyricSlides(lines, { ...defaultStyle, linesPerSlide: 1 }),
    } as DeckItem;
  const previous = {
    itemId: null,
    slideId: null,
    text: "",
    style: defaultStyle,
    blank: true,
  } as OutputState;
  const output = confidenceForSlide(
    [item],
    item.id,
    item.slides[0].id,
    previous,
  );
  assert.equal(output.nextLine, "Ángel canta");
  assert.deepEqual(output.nextChords, [
    { column: 0, chord: "G" },
    { column: 6, chord: "D/F#" },
  ]);
  const layout = confidenceLayout(output, 1280, 720);
  assert.equal(layout.next[0].chords.indexOf("D/F#"), 6);
  const other = { ...item, id: "other" },
    across = confidenceForSlide(
      [item, other],
      item.id,
      item.slides[1].id,
      previous,
    );
  assert.equal(across.nextLine, "Una línea");
  assert.equal(across.nextChords?.[0].chord, "C");
  const chorus = lyricLines("[Coro]\n[C]Canta\n[Verso]\n[G]Verso\n{chorus}");
  assert.equal(chorus.lines.at(-1)?.text, "Canta");
  assert.equal(chorus.lines.at(-1)?.chords?.[0].chord, "C");
});

test("Confidence and Charts share pickup spacing for the current and upcoming lyrics", () => {
  const chart = "[F#m7] Amazing [C]grace\n[G/B]   How [Am]sweet";
  const lines = lyricLines(chart).lines;
  const item = {
    id: "song",
    kind: "song",
    lines,
    slides: lyricSlides(lines, { ...defaultStyle, linesPerSlide: 1 }),
  } as DeckItem;
  const [first, second] = item.slides;
  assert.equal(first.text, "Amazing grace");
  assert.equal(second.text, "How sweet");
  const output = confidenceForSlide([item], item.id, first.id, {
    itemId: null,
    slideId: null,
    blank: true,
    style: defaultStyle,
    text: "",
  });
  const layout = confidenceLayout(output, 1280, 720);
  assert.deepEqual(
    [...layout.rows, ...layout.next],
    parseChart(chart).map(({ text, chords }) => ({ text, chords })),
  );
  assert.equal(layout.rows[0].text, "    Amazing grace");
  assert.equal(layout.next[0].text, "   How sweet");
});

test("confidence marks held syllables in current and next lines while slides keep whole words", () => {
  const chart = "Ale[C][G/B]lu[D]ya\nto[Am][F]gether";
  const lines = lyricLines(chart).lines;
  const item = {
    id: "song",
    kind: "song",
    lines,
    slides: lyricSlides(lines, { ...defaultStyle, linesPerSlide: 1 }),
  } as DeckItem;
  assert.deepEqual(
    item.slides.map(({ text }) => text),
    ["Aleluya", "together"],
  );
  const live = confidenceForSlide([item], item.id, item.slides[0].id, {
    itemId: null,
    slideId: null,
    blank: true,
    style: defaultStyle,
    text: "",
  });
  const layout = confidenceLayout(live, 1280, 720);
  assert.deepEqual(layout.rows, [
    { text: "Ale- lu- ya", chords: "   C G/B D" },
  ]);
  assert.deepEqual(layout.next, [{ text: "to - gether", chords: "  Am F" }]);
  const hidden = confidenceLayout(live, 1280, 720, {
    showChords: false,
    showNextLine: true,
  });
  assert.deepEqual(hidden.rows, [{ text: "Aleluya", chords: "" }]);
  assert.deepEqual(hidden.next, [{ text: "together", chords: "" }]);
  assert.deepEqual(confidenceRows(chordLine("a[G]b")), {
    text: "ab",
    chords: " G",
  });
  assert.deepEqual(confidenceRows(chordLine("[C][G]Sing")), {
    text: "Sing",
    chords: "C G",
  });
});

test("the Confidence Monitor can preview a configurable number of lines from the next slide", () => {
  const original = { id: "confidence", kind: "confidence", name: "" };
  const defaults = outputInput.parse(original);
  assert.equal(defaults.kind === "confidence" && defaults.nextLineCount, 1);
  const options = outputInput.parse({ ...original, nextLineCount: 2 });
  assert.equal(
    outputInput.safeParse({ ...original, nextLineCount: 9 }).success,
    false,
  );

  const lines = lyricLines("[C]First\n\n[G]Second\n[Am]Third\n[F]Fourth").lines;
  const item = {
    id: "song",
    kind: "song",
    lines,
    slides: lyricSlides(lines, defaultStyle),
  } as DeckItem;
  const state = confidenceForSlide([item], item.id, item.slides[0].id, {
    itemId: null,
    slideId: null,
    blank: true,
    style: defaultStyle,
    text: "",
  });
  assert.deepEqual(confidenceLayout(state, 1280, 720).next, [
    { text: "Second", chords: "G" },
  ]);
  assert.equal(options.kind, "confidence");
  assert.deepEqual(confidenceLayout(state, 1280, 720, options).next, [
    { text: "Second", chords: "G" },
    { text: "Third", chords: "Am" },
  ]);
  assert.deepEqual(
    confidenceLayout({ ...state, nextLines: undefined }, 1280, 720, options)
      .next,
    [{ text: "Second", chords: "G" }],
  );
  assert.deepEqual(
    confidenceLayout(state, 1280, 720, { ...options, showNextLine: false })
      .next,
    [],
  );
});

test("confidence output can hide chords and the next line independently", () => {
  const output = {
    lines: [chordLine("[F#m7]a[G]b")],
    nextLine: "Sing",
    nextChords: [{ column: 0, chord: "C" }],
    itemStartedAt: null,
  };
  const lyricsOnly = confidenceLayout(output, 1280, 720, {
    showChords: false,
    showNextLine: true,
  });
  assert.deepEqual(lyricsOnly.rows, [{ text: "ab", chords: "" }]);
  assert.deepEqual(lyricsOnly.next, [{ text: "Sing", chords: "" }]);
  const noNext = confidenceLayout(output, 1280, 720, {
    showChords: true,
    showNextLine: false,
  });
  assert.equal(noNext.rows[0].chords, "F#m7 G");
  assert.deepEqual(noNext.next, []);
});
