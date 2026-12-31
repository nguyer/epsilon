import { test } from "node:test";
import assert from "node:assert/strict";
import {
  groupSheets,
  readerSheets,
  playingRow,
  sheetIndex,
  snappedSheet,
  mouseSheet,
  type ReaderSong,
} from "../src/musician/reader-pages";
import { ReaderMotion } from "../src/musician/reader-motion";
const song = (
  itemId: string,
  chart = "[C]First line\n{new_page}\n[G]Second page",
): ReaderSong => ({
  itemId,
  chart,
  identity: itemId,
  title: itemId,
  arrangementInfo: "Default · C",
  resourceId: null,
  ready: true,
});
test("each song spans its own pages with one dock even for repeated arrangements", () => {
  const sheets = readerSheets(
    [
      song("first"),
      { ...song("pdf"), resourceId: "doc" },
      { ...song("last"), identity: "first" },
    ],
    1024,
    700,
    new Map([["doc", 3]]),
  );
  const groups = groupSheets(sheets);
  assert.deepEqual(
    groups.map(({ itemId, start, pages }) => [itemId, start, pages.length]),
    [
      ["first", 0, 2],
      ["pdf", 2, 3],
      ["last", 5, 2],
    ],
  );
  assert.deepEqual(
    groups.flatMap((g) => g.pages),
    sheets,
  );
});
test("one strip crosses chart and PDF song boundaries in either direction without losing pages", () => {
  const songs = [
    song("first"),
    { ...song("pdf"), resourceId: "document" },
    song("last", "[D]Last song"),
  ];
  const sheets = readerSheets(songs, 1024, 700, new Map([["document", 3]]));
  assert.deepEqual(
    sheets.map((sheet) => [sheet.song.itemId, sheet.page]),
    [
      ["first", 0],
      ["first", 1],
      ["pdf", 0],
      ["pdf", 1],
      ["pdf", 2],
      ["last", 0],
    ],
  );
  assert.equal(sheetIndex(sheets, { itemId: "pdf", page: -1 }), 4);
  assert.equal(sheetIndex(sheets, { itemId: "first", page: 999 }), 1);
  assert.equal(sheetIndex(sheets, { itemId: "last", page: 0 }), 5);
  assert.equal(new Set(sheets.map((sheet) => sheet.key)).size, sheets.length);
  assert.ok(
    sheets[1].layout?.pages[1][0].some((row) => row.text === "Second page"),
  );
});
test("late PDF counts and viewport reflow preserve the logical current song/page", () => {
  const songs = [{ ...song("pdf"), resourceId: "document" }, song("chart")];
  const loading = readerSheets(songs, 800, 600, new Map());
  assert.equal(loading[0].ready, false);
  const anchor = { itemId: "chart", page: 1 };
  assert.equal(sheetIndex(loading, anchor), 2);
  const ready = readerSheets(songs, 800, 600, new Map([["document", 8]]));
  assert.equal(sheetIndex(ready, anchor), 9);
  assert.equal(
    loading[2].key,
    ready[9].key,
    "The real current page keeps its identity as earlier songs load",
  );
  const resized = readerSheets(songs, 1200, 900, new Map([["document", 8]]));
  assert.equal(resized[sheetIndex(resized, anchor)].key, ready[9].key);
});
test("selection commits only at snapped positions, including fractional widths and resisted ends", () => {
  assert.equal(snappedSheet(500, 800, 4), null);
  assert.equal(snappedSheet(800, 800, 4), 1);
  assert.equal(snappedSheet(2400.75, 800.25, 4), 3);
  assert.equal(snappedSheet(-20, 800, 4), null);
  assert.equal(snappedSheet(0, 0, 4), null);
  assert.equal(snappedSheet(0, 800, 0), null);
});
test("continuous page turns defer repagination until cancelled or settled", () => {
  const motion = new ReaderMotion();
  motion.setMoving(true);
  motion.setMoving(true);
  assert.equal(motion.running, true);
  motion.cancel();
  assert.equal(motion.running, false);
  motion.setMoving(true);
  motion.setMoving(false);
  assert.equal(motion.running, false);
});
test("fast mouse flicks stop at the adjacent page and respect the service ends", () => {
  assert.equal(mouseSheet(3300, 4000, 10, 1000, 8), 3);
  assert.equal(mouseSheet(4700, 4000, -10, 1000, 8), 5);
  assert.equal(mouseSheet(-50, 0, 10, 1000, 8), 0);
  assert.equal(mouseSheet(7500, 7000, -10, 1000, 8), 7);
});

test("shared transport follows the right chorus occurrence in each local layout", () => {
  const time = {
    itemId: "a",
    arrangementId: "arr",
    trackId: "mix",
    musicalKey: "C",
    serviceId: "service",
    title: "Song",
    at: 1000,
    duration: 5000,
    position: 900,
    status: "playing" as const,
  };
  const markers = [
    { ms: 1000, line: 0, text: "Sing" },
    { ms: 2000, line: 1, text: "Sing" },
  ];
  for (const width of [375, 1200]) {
    const [sheet] = readerSheets(
      [
        {
          ...song("a", "{soc}\n[C]Sing\n{eoc}\n{new_page}\n{chorus}"),
          arrangementId: "arr",
          musicalKey: "C",
          trackTimings: [{ trackId: "mix", musicalKey: "C", markers }],
        },
      ],
      width,
      700,
      new Map(),
    );
    const row = (at: number) => playingRow(sheet, "service", time, at);
    assert.equal(row(1000), undefined);
    assert.equal(row(1100), 1);
    assert.equal(playingRow(sheet, "other", time, 1100), undefined);
    assert.equal(
      playingRow(sheet, "service", { ...time, trackId: "wrong" }, 1100),
      undefined,
    );
    assert.equal(
      playingRow(sheet, "service", { ...time, status: "stopped" }, 1100),
      undefined,
    );
    const repeated = playingRow(
      sheet,
      "service",
      { ...time, position: 2150, status: "paused" },
      8000,
    );
    assert.equal(repeated, 4);
    assert.equal(sheet.layout?.chartRows[repeated! + 1][0].page, 1);
    assert.equal(row(2100), undefined);
  }
});
