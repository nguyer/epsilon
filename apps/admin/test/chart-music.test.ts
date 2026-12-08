import { test } from "node:test";
import assert from "node:assert/strict";
import { arrangementInput, type Arrangement } from "@church/music-model";
import {
  arrangementForKey,
  arrangementTracks,
  musicChoices,
  multitrackGainDb,
  musicResource,
  practiceArrangement,
  selectTrack,
  summarizeArrangement,
} from "../src/musician/chart-music";

const pdf = (id: string) => ({
  id,
  name: id + ".pdf",
  kind: "pdf" as const,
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

test("each multitrack uses only stems for its key and resolves old track preferences", () => {
  const song = arrangement("a", "Default", "[G]Verse", []);
  const audio = (
    id: string,
    kind: "stem" | "practice",
    musicalKey?: Arrangement["musicalKey"],
  ) => ({ ...pdf(id), mime: "audio/wav", kind, musicalKey });
  song.resources = [
    audio("click-g", "stem"),
    audio("guide-g", "stem", "G"),
    audio("click-d", "stem", "D"),
    audio("guide-d", "stem", "D"),
    audio("demo", "practice", "D"),
  ];
  const tracks = arrangementTracks(song);
  assert.equal(selectTrack(tracks, "G")?.id, "multitrack:G");
  assert.equal(selectTrack(tracks, "G", "multitrack")?.id, "multitrack:G");
  assert.equal(selectTrack(tracks, "G", "demo")?.id, "demo");
  assert.deepEqual(
    selectTrack(tracks, "G", "multitrack:D")?.resources.map(({ id }) => id),
    ["click-d", "guide-d"],
  );
  const offline = arrangementTracks(song, (files) =>
    files.every(({ id }) => id !== "guide-d"),
  );
  assert.deepEqual(
    offline.map(({ id }) => id),
    ["multitrack:G", "demo"],
  );
  assert.equal(selectTrack([], "G"), undefined);
});

test("a scheduled key only uses resources recorded in that key", () => {
  const song = arrangement("a", "Default", "[G]Verse", ["lead"]);
  song.resources.push({ ...pdf("other"), musicalKey: "D" });
  assert.equal(
    musicResource(arrangementForKey(song, "D"), "lead", false, 0),
    "other",
  );
  assert.equal(
    musicResource(arrangementForKey(song, "A"), undefined, false, 0),
    null,
  );
  assert.equal(
    musicResource(arrangementForKey(song), undefined, false, 0),
    "lead",
  );
});

test("shared playback gain follows the selected multitrack key and leaves practice tracks at unity", () => {
  const source = { ...arrangement("a", "Default", "", []), playbackGainDb: -8 };
  assert.equal(multitrackGainDb(source, { musicalKey: "D" }), -8);
  const configured = { ...source, stemGainDbByKey: { G: -4, D: 2 } };
  assert.equal(multitrackGainDb(configured, {}), -4);
  assert.equal(multitrackGainDb(configured, { musicalKey: "D" }), 2);
  assert.equal(multitrackGainDb(configured, { musicalKey: "C" }), 0);
  assert.equal(multitrackGainDb(configured), 0);
  assert.equal(multitrackGainDb({ ...source, stemGainDbByKey: {} }, {}), 0);
});
