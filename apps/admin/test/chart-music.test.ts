import { test } from "node:test";
import assert from "node:assert/strict";
import { arrangementInput, type Arrangement } from "@church/music-model";
import {
  musicChoices,
  musicResource,
  practiceArrangement,
  selectTrack,
  summarizeArrangement,
} from "../src/musician/chart-music";

const pdf = (id: string) => ({
  id,
  name: id + ".pdf",
  kind: "pdf" as const,
  source: null,
  mime: "application/pdf",
  bytes: 42,
});
function arrangement(
  id: string,
  name: string,
  chart: string,
  pdfIds: string[],
): Arrangement {
  return {
    ...arrangementInput.parse({ name, musicalKey: "G", chart }),
    id,
    songId: "song",
    trashedResources: [],
    resources: pdfIds.map(pdf),
  };
}

test("music choices include the ChordPro chart and every PDF from an arrangement", () => {
  const song = arrangement("a", "Default", "[G]Verse", ["lead", "choir"]);
  assert.deepEqual(
    musicChoices(summarizeArrangement(song)).map((choice) => choice.resourceId),
    [null, "lead", "choir"],
  );
  assert.equal(musicResource(song, undefined, false, 0), "lead");
  assert.equal(musicResource(song, null, false, 0), null);
  assert.equal(musicResource(song, "choir", true, 2), "choir");
  assert.equal(musicResource(song, undefined, true, 2), null);
});

test("standalone practice prefers the Default arrangement when it has music and honors direct arrangement choices", () => {
  const empty = arrangement("a", "Default", "  ", []);
  const alternative = arrangement("b", "Choir", "", ["choir"]);
  const withChart = { ...empty, chart: "Verse" };
  assert.equal(practiceArrangement([alternative, withChart]), withChart);
  assert.equal(practiceArrangement([empty, alternative]), alternative);
  assert.equal(practiceArrangement([withChart, alternative], "b"), alternative);
  assert.equal(musicResource(alternative, null, true, 0), "choir");
});

test("track selection honors the available preference and falls back to multitrack or the first practice track", () => {
  const practices = [{ id: "demo" }, { id: "rehearsal" }];
  assert.equal(selectTrack(true, practices, "rehearsal"), "rehearsal");
  assert.equal(selectTrack(true, practices, "multitrack"), "multitrack");
  assert.equal(selectTrack(true, practices, "deleted"), "multitrack");
  assert.equal(selectTrack(false, practices, "multitrack"), "demo");
  assert.equal(selectTrack(false, [], "rehearsal"), undefined);
});
