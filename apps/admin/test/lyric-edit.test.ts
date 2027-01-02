import { test } from "node:test";
import assert from "node:assert/strict";
import { lyricLines, lyricSlides, defaultStyle } from "@church/slides-model";
import { editLyrics } from "../src/slides/lyric-edit";
test("lyrics preserve chords, markup, comments and repeated chorus sources", () => {
  const chart =
    "{soc}\r\n  [C]How graet [D/F#]Thou <b>art</b>\r\n{c: sing}\r\n[G]Amen\r\n{eoc}\r\n{chorus}";
  const next = editLyrics(chart, 2, 3, "How great Thou art\nAmen");
  assert.equal(next, chart.replace("graet", "great"));
  assert.equal(lyricLines(next!).lines[2].text, "How great Thou art");
});
test("blank lines split and rejoin slides without moving the next chord", () => {
  const chart = "[C]Sing [G]now";
  const split = editLyrics(chart, 0, 0, "Sing\n\nnow");
  assert.equal(split, "[C]Sing\n\n[G]now");
  assert.equal(lyricSlides(lyricLines(split!).lines, defaultStyle).length, 2);
  assert.equal(editLyrics(split!, 1, 1, "now", true), "[C]Sing\n[G]now");
  assert.equal(editLyrics("[C]Sing\n[G]now", 0, 1, "Sing now"), chart);
});
test("word anchors follow corrected lyrics over a break, and ambiguous deletions are refused", () => {
  assert.equal(
    editLyrics("[C]Sing [G]now", 0, 0, "Sing\n\nToday"),
    "[C]Sing\n\n[G]Today",
  );
  assert.equal(editLyrics("[C]One [D]two [E]three", 0, 0, "One three"), null);
  assert.equal(
    editLyrics("[G]Love [D]here", 0, 0, "Love is here"),
    "[G]Love is [D]here",
  );
  assert.equal(
    editLyrics("[A]Se[C#]ñor [D]Jesús", 0, 0, "Señor\nJesús"),
    "[A]Se[C#]ñor\n[D]Jesús",
  );
});
test("protect structural boundaries, markup and hidden music", () => {
  for (const text of ["{soc}", "[A]Hi", "#hidden"])
    assert.equal(editLyrics("Hi", 0, 0, text), null);
  assert.equal(editLyrics("one\n\n{sov}\ntwo", 1, 1, "two", true), null);
  assert.equal(editLyrics("one\n[G]\ntwo", 0, 1, "joined"), null);
  assert.equal(
    editLyrics("one\n[G]\ntwo", 0, 1, "one\n\nthree"),
    "one\n[G]\n\nthree",
  );
});
test("clear a slide while keeping chord columns, section markers and hidden rows", () => {
  const chart =
    "{sov}\r\n[C]Sing [G]now\r\n# keep\r\n[D/F#]\r\n[A]Amen\r\n{eov}\r\n\r\nNext";
  assert.equal(
    editLyrics(chart, 0, 1, ""),
    "{sov}\r\n[C]     [G]\r\n# keep\r\n[D/F#]\r\n[A]\r\n{eov}\r\n\r\nNext",
  );
  assert.equal(
    editLyrics("First\n\nDelete\n\nLast", 1, 1, "   "),
    "First\n\n\n\nLast",
  );
  assert.equal(editLyrics("Only", 0, 0, ""), "");
});
test("appending a new slide keeps trailing chords and intervening comments", () => {
  const chart = "[C]Sing\n# keep\nAmen[G]\n\nNext";
  assert.equal(
    editLyrics(chart, 0, 1, "Sing\nAmen\n\nNew"),
    chart.replace("[G]", "[G]\n\nNew"),
  );
});
