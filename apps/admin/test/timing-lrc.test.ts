import { test } from "node:test";
import assert from "node:assert/strict";
import { importLrc, exportLrc } from "../src/timing-lrc";

const lines = ["", "¡Santo, Santo!", "Cuán grande", "¡Santo, Santo!"].map(
  (text) => ({ text }),
);
test("LRC imports timestamps in order and uses the original arrangement lyrics", () => {
  const source =
    "\uFEFF[ar:Choir]\r\n[00:18.00][01:01.123]SANTO SANTO\r\n[00:06]\r\n[00:25.4]Cua\u0301n   grande\r\n[offset:+100]";
  assert.deepEqual(
    importLrc(source, lines),
    [5900, 17900, 25300, 61023].map((ms, line) => ({
      ms,
      line,
      text: lines[line].text,
    })),
  );
});
test("LRC exports ordinary timestamped lines including empty cues with millisecond precision", () => {
  const markers = [
    { ms: 6000, line: 0, text: "" },
    { ms: 6001123, line: 2, text: lines[2].text },
  ];
  const file = exportLrc(markers, lines);
  assert.equal(file, "[00:06.00]\n[100:01.123]Cuán grande\n");
  assert.deepEqual(importLrc(file, lines), markers);
});
test("ambiguous and unknown lines need review, including duplicate timestamps", () => {
  assert.deepEqual(importLrc("[00:01]Santo Santo\n[00:01]Missing", lines), [
    { ms: 1000, line: -1, text: "Santo Santo" },
    { ms: 1000, line: -1, text: "Missing" },
  ]);
});
test("LRC preserves the chosen occurrence across export, ignoring stale hints", () => {
  const markers = [{ ms: 4200, line: 3, text: lines[3].text }];
  const file = exportLrc(markers, lines);
  assert.deepEqual(importLrc(file, lines), markers);
  assert.equal(
    importLrc(file.replace("¡Santo, Santo!", "Cuán grande"), lines)?.[0].line,
    2,
  );
});
test("rejects invalid, empty and oversized imports without partially applying them", () => {
  for (const input of [
    "",
    "[ti:Title]",
    "[00:60]wrong",
    "[00:01]ok\nbad",
    "[1440:00.001]late",
    "[00:01]".repeat(2001),
    "[00:01]" + "a".repeat(4097),
  ])
    assert.equal(importLrc(input, lines), null);
});
