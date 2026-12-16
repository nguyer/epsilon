import assert from "node:assert/strict";
import { test } from "node:test";
import { lyricLines } from "@church/slides-model";
import { parseChart } from "../src/musician/chord-chart";
import { createPdfSongDraft, type PdfSongRun } from "../src/pdf-song-layout";

function run(text: string, x: number, y: number, height = 10): PdfSongRun {
  return { text, x, y, height, width: Array.from(text).length * 5 };
}

test("imports printed chords at syllables, pickups and instrumental rows", () => {
  const draft = createPdfSongDraft(
    [
      {
        width: 600,
        runs: [
          run("Título: Cerca de Ti", 50, 30, 24),
          run("Autor: Test", 50, 55),
          run("Tono: B♭ | Tempo: 120 | Compás: 6/8", 50, 70),
          run("Verso 1", 50, 100),
          run("F/A", 35, 118),
          run("Bb", 50, 118),
          run("Dm7", 60, 118),
          run("C7", 100, 118),
          run("Cerca de Ti", 50, 130),
          run("Interludio", 50, 155),
          run("F", 50, 170),
          run("C/E", 90, 170),
          run("[Coro 1]", 50, 185),
          run("Aquí estás", 50, 200),
          run("Coro 2", 50, 220),
          run("Dm", 50, 230),
          run("Aquí sigues", 50, 242),
          run("Puente", 50, 265),
          run("Luz", 50, 280),
        ],
      },
    ],
    "fallback.pdf",
  );
  assert.equal(draft.title, "Cerca de Ti");
  assert.equal(draft.author, "Test");
  assert.equal(draft.musicalKey, "Bb");
  assert.equal(draft.bpm, 120);
  assert.equal(draft.timeSignature, "6/8");
  assert.equal(draft.hasChords, true);
  assert.equal(
    draft.chart,
    [
      "{start_of_verse: Verso 1}",
      "[F/A] [Bb]Ce[Dm7]rca de T[C7]i",
      "{end_of_verse}",
      "",
      "{start_of_section: Interludio}",
      "[F] [C/E]",
      "{end_of_section}",
      "",
      "{start_of_chorus: Coro 1}",
      "Aquí estás",
      "{end_of_chorus}",
      "",
      "{start_of_chorus: Coro 2}",
      "[Dm]Aquí sigues",
      "{end_of_chorus}",
      "",
      "{start_of_bridge: Puente}",
      "Luz",
      "{end_of_bridge}",
    ].join("\n"),
  );
  const charts = parseChart(draft.chart);
  assert.deepEqual(
    charts.filter((row) => row.kind === "section").map((row) => row.text),
    ["Verso 1", "Interludio", "Coro 1", "Coro 2", "Puente"],
  );
  const slides = lyricLines(draft.chart);
  assert.deepEqual(
    slides.lines
      .filter((line) => line.text)
      .map(({ section, text }) => [section, text]),
    [
      ["Verso 1", "Cerca de Ti"],
      ["Coro 1", "Aquí estás"],
      ["Coro 2", "Aquí sigues"],
      ["Puente", "Luz"],
    ],
  );
});

test("keeps columns in reading order and lyrics without printed chords", () => {
  const draft = createPdfSongDraft(
    [
      {
        width: 600,
        runs: [
          run("Verse", 50, 90),
          run("Chorus", 350, 90),
          run("First line", 50, 110),
          run("Third line", 350, 110),
          run("Second line", 50, 130),
          run("Fourth line", 350, 130),
        ],
      },
      { width: 600, runs: [] },
    ],
    "Practice chart.pdf",
  );
  assert.equal(draft.title, "Practice chart");
  assert.equal(
    draft.chart,
    [
      "{start_of_verse: Verse}",
      "First line",
      "Second line",
      "{end_of_verse}",
      "",
      "{start_of_chorus: Chorus}",
      "Third line",
      "Fourth line",
      "{end_of_chorus}",
    ].join("\n"),
  );
  assert.equal(draft.hasChords, false);
  assert.equal(draft.skippedPages, 1);
  assert.equal(
    createPdfSongDraft([{ width: 600, runs: [] }], "Scan.pdf").chart,
    "",
  );
});

test("imports Secuencias sections, performance notes, and chords with split extensions", () => {
  const body = (
    text: string,
    x: number,
    y: number,
    height: number,
    font = "bold",
  ) => ({
    ...run(text, x, y, height),
    font,
  });
  const draft = createPdfSongDraft(
    [
      {
        width: 612,
        runs: [
          body("Song name", 69, 70, 23),
          body("Página:", 495, 70, 10),
          body("Artista", 69, 88, 11, "regular"),
          body("Tono:", 415, 88, 10),
          body("D", 442, 88, 10, "regular"),
          body("Tempo:", 460, 88, 10),
          body("80", 495, 88, 10, "regular"),
          body("Time:", 514, 88, 10),
          body("6/8", 544, 88, 10, "regular"),
          body("V1 C It C", 69, 113, 10),
          body("I", 73, 145, 10),
          body("INTRO", 90, 146, 14.8),
          body("Sólo piano", 200, 160, 12.4, "regular"),
          body("D /F", 70, 190, 13.6),
          body("2", 76, 187, 10),
          body("A", 110, 190, 13.6),
          body("add4", 116, 187, 10),
          body("V1", 72, 222, 10),
          body("VERSO 1", 90, 223, 14.8),
          body("C", 70, 245, 13.6),
          body("D", 120, 245, 13.6),
          body("Camina -", 70, 256, 13.6, "regular"),
          body("ré", 120, 256, 13.6, "regular"),
          body("Rp", 334, 145, 10),
          body("REPETIR", 352, 146, 14.8),
          body("Banda", 468, 160, 12.4, "regular"),
          body("C", 330, 190, 13.6),
          body("También aquí", 330, 201, 13.6, "regular"),
          body("© Copyright", 410, 744, 8.5, "regular"),
        ],
        accidentals: [{ x: 91, y: 190, text: "#" }],
      },
    ],
    "file.pdf",
  );
  assert.equal(draft.title, "Song name");
  assert.equal(draft.author, "Artista");
  assert.equal(draft.bpm, 80);
  assert.equal(draft.musicalKey, "D");
  assert.equal(draft.timeSignature, "6/8");
  assert.equal(
    draft.chart,
    [
      "{start_of_section: INTRO}",
      "{c: Sólo piano}",
      "[D2/F#] [Aadd4]",
      "{end_of_section}",
      "",
      "{start_of_verse: VERSO 1}",
      "[C]Camina[D]ré",
      "{end_of_verse}",
      "",
      "{start_of_section: REPETIR}",
      "{c: Banda}",
      "[C]También aquí",
      "{end_of_section}",
    ].join("\n"),
  );
});
