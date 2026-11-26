import { test } from "node:test";
import assert from "node:assert/strict";
import { lyricLines } from "@church/slides-model";
import { condenseLyrics } from "../src/print-lyrics";

test("prints counts for adjacent repetitions and keeps distant repeats in order", () => {
  const chorus = { text: "Glory\nGlory\nAmen", heading: "Chorus" };
  assert.deepEqual(
    condenseLyrics([
      chorus,
      chorus,
      { text: "Verse" },
      chorus,
      { text: "Amen\nAmen\nAmen" },
    ]).map(({ text }) => text),
    ["Glory (2x)\nAmen\n(2x)", "Verse", "Glory (2x)\nAmen", "Amen (3x)"],
  );
});

test("combines numbered sections with identical lyrics and includes unlabeled copies", () => {
  const puente = [
    "Mi vergüenza Él borró",
    "En la cruz la derrotó",
    "De la tumba me sacó",
    "Aleluya vivo estoy",
  ].join("\n");
  assert.deepEqual(
    condenseLyrics([
      { heading: "Puente 1", text: puente },
      { heading: "Puente 2", text: puente },
      { text: puente },
      { text: puente },
    ]),
    [{ heading: "Puente", text: puente + "\n(4x)" }],
  );
  assert.deepEqual(condenseLyrics([]), []);
});

test("counts copies across blank lines and separates the unique closing lyric", () => {
  const coro = "No me detengo\nMi Dios vivo está\nCómo me voy a callar";
  assert.deepEqual(
    condenseLyrics([
      { heading: "Coro", text: coro },
      { text: coro },
      { text: coro + "\nAlaba a Dios mi corazón" },
    ]),
    [
      { heading: "Coro", text: coro + " (3x)" },
      { heading: undefined, text: "Alaba a Dios mi corazón" },
    ],
  );
});

test("keeps different section names and numbered sections with different lyrics", () => {
  const stanzas = [
    { heading: "Verse 1", text: "Amen" },
    { heading: "Chorus", text: "Amen" },
    { heading: "Verse 2", text: "Amen" },
    { heading: "Verse 3", text: "Alleluia" },
    { heading: "Verse 4", text: "Alleluia\nAgain" },
  ];
  assert.deepEqual(condenseLyrics(stanzas), stanzas);
});

test("headers follow explicit sections and chorus repeats, including after blank lines", () => {
  const { lines, sectionHeaders } = lyricLines(
    "Opening\n{soc}\nFirst\n\nSecond\n{eoc}\n{c: Softly}\nThird\n{c: Verse 2}\nFourth\n{chorus}",
  );
  assert.deepEqual(
    lines.map(({ text, index }) => [text, sectionHeaders[index] ?? null]),
    [
      ["Opening", null],
      ["First", "Chorus"],
      ["Second", null],
      ["Third", null],
      ["Fourth", "Verse 2"],
      ["First", "Chorus"],
      ["Second", null],
    ],
  );
});

test("standard section directives support labels, aliases and chorus repeat labels", () => {
  const chart = [
    '{start_of_verse label="Verse 1"}',
    "Verse lyric",
    "{end_of_verse}",
    "{sob: label='Puente\\nTodos'}",
    "Bridge lyric",
    "{eob}",
    "{start_of_chorus}",
    "{comment: Sing together}",
    "[G] [F]",
    "Chorus lyric",
    "{comment_italic Quietly}",
    "Second line",
    "{end_of_chorus}",
    "{chorus: Final}",
    "{start_of_chorus: Coro nuevo}",
    "New chorus",
    "{end_of_chorus}",
    "{chorus}",
  ].join("\n");
  const { lines, sectionHeaders } = lyricLines(chart);
  assert.deepEqual(
    lines.map(({ index, text }) => [sectionHeaders[index] ?? null, text]),
    [
      ["Verse 1", "Verse lyric"],
      ["Puente\nTodos", "Bridge lyric"],
      ["Chorus", "Chorus lyric"],
      [null, "Second line"],
      ["Final", "Chorus lyric"],
      [null, "Second line"],
      ["Coro nuevo", "New chorus"],
      ["Coro nuevo", "New chorus"],
    ],
  );
});
