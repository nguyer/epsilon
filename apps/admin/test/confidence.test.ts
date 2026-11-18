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
  type DeckItem,
  type OutputState,
} from "@church/slides-model";
import { elapsedTime } from "../src/slides/Clock";
import {
  confidenceLayout,
  wrapConfidenceRow,
} from "../src/slides/confidence-layout";

test("confidence wrapping preserves chord anchors and enlarges long lines without clipping", () => {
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
  assert.ok(layout.font >= 50, `Room-readable font: ${layout.font}`);
  assert.ok(layout.rows.length > 2);
  assert.ok(layout.units * layout.font <= 720 * 0.84);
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
    text: "a    b",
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
