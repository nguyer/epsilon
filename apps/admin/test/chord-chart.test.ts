import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChart, layoutChart } from "../src/musician/chord-chart";
test("musician charts align chords above lyrics and retain instrumental rows and section instructions", () => {
  const rows = parseChart(
    "{title: Metadata}\n[Verso 1]\n[C]Amazing [G/B]grace\n[C] [F] [G]\n{comment: Softly}\n{soc}\n[F]Coro\n{eoc}\n{chorus}",
  );
  assert.equal(rows[0].text, "Verso 1");
  const line = rows.find((row) => row.text === "Amazing grace")!;
  assert.equal(line.chords?.indexOf("G/B"), line.text.indexOf("grace"));
  assert.ok(
    rows.some(
      (row) => row.kind === "line" && !row.text && row.chords?.includes("F"),
    ),
  );
  assert.ok(rows.some((row) => row.kind === "note" && row.text === "Softly"));
  assert.equal(rows.filter((row) => row.text === "Coro").length, 2);
  assert.ok(!rows.some((row) => row.text.includes("Metadata")));
});
test("charts fill columns before paging and preserve every row while reflowing", () => {
  const chart = Array.from({ length: 55 }, (_, i) => `Line ${i}`).join("\n");
  const wide = layoutChart(chart, 1280, 750),
    narrow = layoutChart(chart, 500, 750);
  assert.equal(wide.columns, 3);
  assert.equal(narrow.columns, 1);
  assert.equal(wide.pages.length, 1);
  assert.ok(narrow.pages.length > 1);
  for (const layout of [wide, narrow])
    assert.deepEqual(
      layout.pages.flat(2).map((row) => row.text),
      chart.split("\n"),
    );
  assert.notEqual(wide.signature, narrow.signature);
});
test("section titles stay with their first line and explicit breaks advance columns or pages", () => {
  const layout = layoutChart(
    "One\nTwo\n[Verse]\nNext\n{column_break}\nOther\n{new_page}\nLast",
    1280,
    230,
  );
  const columns = layout.pages.flat();
  const section = columns.find((column) =>
    column.some((row) => row.text === "Verse"),
  )!;
  assert.ok(section.some((row) => row.text === "Next"));
  assert.equal(layout.pages.at(-1)?.[0][0].text, "Last");
});
test("long paired rows wrap without losing lyric words or chord labels", () => {
  const layout = layoutChart(
    "[C]A long lyric line with many words that wraps across the available space [F#m7]and ends here",
    400,
    800,
  );
  const rows = layout.pages.flat(2);
  assert.equal(
    rows.map((row) => row.text.trim()).join(" "),
    "A long lyric line with many words that wraps across the available space and ends here",
  );
  assert.equal(
    rows
      .map((row) => row.chords ?? "")
      .join(" ")
      .match(/F#m7/g)?.length,
    1,
  );
});

test("only the first chart page reserves compact metadata header space", () => {
  const chart = Array.from({ length: 20 }, (_, i) => `Line ${i}`).join("\n"),
    layout = layoutChart(chart, 500, 250);
  assert.equal(layout.header, 54);
  assert.equal(layout.pages[0][0].length, 5);
  assert.equal(layout.pages[1][0].length, 7);
  assert.deepEqual(
    layout.pages.flat(2).map((row) => row.text),
    chart.split("\n"),
  );
});

test("lyrics only hides chord rows while retaining lyrics, headings and instructions", () => {
  const chart =
    "[Verse]\n[C]Amazing [G]grace\n{comment: Quietly}\n" +
    Array(20).fill("[F]Sing [C]together").join("\n");
  const normal = layoutChart(chart, 500, 500);
  const lyrics = layoutChart(chart, 500, 500, 0, "C", true);
  assert.ok(normal.pages.flat(2).some((row) => row.chords));
  assert.ok(lyrics.pages.flat(2).every((row) => !row.chords));
  assert.deepEqual(
    lyrics.pages.flat(2).map((row) => row.text),
    normal.pages.flat(2).map((row) => row.text),
  );
  assert.ok(lyrics.pages.length < normal.pages.length);
  assert.notEqual(lyrics.signature, normal.signature);
});

test("charts align dashes under mid-word chords and leave lyrics-only words intact", () => {
  const chart = "{soc}\n[Am7]Ama[G][D/F#]zing grace\n{eoc}\n{chorus}";
  const normal = parseChart(chart).filter(({ kind }) => kind === "line");
  const lyrics = parseChart(chart, 0, "", true).filter(
    ({ kind }) => kind === "line",
  );
  assert.deepEqual(
    normal.map(({ text, chords }) => [text, chords]),
    [
      ["Ama - zing grace", "Am7 G D/F#"],
      ["Ama - zing grace", "Am7 G D/F#"],
    ],
  );
  assert.deepEqual(
    lyrics.map(({ text, chords }) => [text, chords]),
    [
      ["Amazing grace", ""],
      ["Amazing grace", ""],
    ],
  );
});

test("Charts only mark shared intra-word changes or gaps forced by chord spacing", () => {
  const chart = "[F]De[C]o\n[F]De[C7][F]o\n[D/F#]A[Bm]mor";
  assert.deepEqual(
    parseChart(chart).map(({ text, chords }) => [text, chords]),
    [
      ["Deo", "F C"],
      ["De - o", "F C7 F"],
      ["A -  mor", "D/F# Bm"],
    ],
  );
  assert.deepEqual(
    parseChart(chart, 0, "", true).map(({ text }) => text),
    ["Deo", "Deo", "Amor"],
  );
});

test("compact column spacing fits three readable columns on a tablet landscape page", () => {
  const layout = layoutChart(
    Array(36).fill("[C]Sing together").join("\n"),
    1100,
    750,
  );
  assert.equal(layout.columns, 3);
  assert.equal(layout.gap, 20);
  assert.equal(layout.pages.length, 1);
  assert.equal(layout.pages.flat(2).length, 36);
});

test("a spaced opening chord precedes lyrics in the rendered chart", () => {
  const chart = "  [F#m7] Amazing [C]grace";
  const [row] = layoutChart(chart, 850, 600).pages.flat(2);
  assert.equal(row.text, "    Amazing grace");
  assert.equal(row.chords?.indexOf("F#m7"), 0);
  assert.equal(row.chords?.indexOf("C"), row.text.indexOf("grace"));
  assert.equal(parseChart(chart, 0, "", true)[0].text, "Amazing grace");
  assert.equal(parseChart("  [F#m7]Amazing grace")[0].text, "Amazing grace");
});

test("charts preserve explicit pickup gaps and align a chord attached to the first word", () => {
  assert.deepEqual(parseChart("[C]    [G]Sing"), [
    { kind: "line", text: "    Sing", chords: "C   G" },
  ]);
  assert.deepEqual(parseChart("[C]  [Am7] Sing"), [
    { kind: "line", text: "     Sing", chords: "C Am7" },
  ]);
});
