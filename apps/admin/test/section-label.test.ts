import { test } from "node:test";
import assert from "node:assert/strict";
import { lyricLines } from "@church/slides-model";
import { sectionLabel } from "../src/slides/section-label";

test("ChordPro section labels use the controller language without changing the chart", () => {
  for (const tag of ["soc", "start_of_chorus", "SOC"]) {
    const { lines } = lyricLines("{" + tag + "}\nSing together\n{eoc}");
    assert.equal(sectionLabel(lines[0].section, "es"), "Coro");
    assert.equal(sectionLabel(lines[0].section, "en"), "Chorus");
    assert.equal(lines[0].section, "chorus");
  }
  assert.equal(sectionLabel("verse 2", "es"), "Verso 2");
  assert.equal(sectionLabel("pre chorus", "es"), "Pre-coro");
  assert.equal(sectionLabel("bridge", "es"), "Puente");
  assert.equal(sectionLabel("save", "es"), "Save");
  assert.equal(sectionLabel("última vez", "es"), "Última vez");
});
