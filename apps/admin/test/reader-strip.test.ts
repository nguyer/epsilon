import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readerSheets,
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
test("audio waits through continuous native scrolling and an interrupted fling, and cancelled waiters cannot resume", async () => {
  const motion = new ReaderMotion(),
    abort = new AbortController();
  motion.setMoving(true);
  let ready = false;
  const idle = motion.whenIdle(new AbortController().signal).then(() => {
    ready = true;
  });
  const abandoned = motion.whenIdle(abort.signal);
  abort.abort();
  await assert.rejects(abandoned);
  motion.setMoving(true);
  await Promise.resolve();
  assert.equal(ready, false);
  motion.setMoving(false);
  await idle;
  assert.equal(ready, true);
  motion.setMoving(true);
  const closing = motion.whenIdle(new AbortController().signal);
  motion.cancel();
  await closing;
  assert.equal(motion.running, false);
});

test("fast mouse flicks stop at the adjacent page and respect the service ends", () => {
  assert.equal(mouseSheet(3300, 4000, 10, 1000, 8), 3);
  assert.equal(mouseSheet(4700, 4000, -10, 1000, 8), 5);
  assert.equal(mouseSheet(-50, 0, 10, 1000, 8), 0);
  assert.equal(mouseSheet(7500, 7000, -10, 1000, 8), 7);
});
