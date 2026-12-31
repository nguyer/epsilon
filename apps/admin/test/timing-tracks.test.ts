import { test } from "node:test";
import assert from "node:assert/strict";
import type { Resource } from "@church/music-model";
import { timingTracks, selectTimingTrack } from "../src/timing-tracks";

function file(
  id: string,
  kind: Resource["kind"],
  musicalKey?: Resource["musicalKey"],
): Resource {
  return { id, kind, musicalKey, name: id, bytes: 20, mime: "audio/wav" };
}
test("timing selectors group stems per key and omit local uploads and PDFs", () => {
  const options = timingTracks({
    musicalKey: "D",
    resources: [
      file("solo", "practice", "C"),
      file("guide", "practice"),
      file("guitar", "stem", "D"),
      file("keys", "stem", "D"),
      file("pdf", "pdf", "E"),
      { ...file("upload", "stem", "F"), local: true },
    ],
  });
  assert.deepEqual(
    options.map((t) => [t.key, t.id, t.files.map((f) => f.id)]),
    [
      ["C", "solo", ["solo"]],
      ["D", "multitrack", ["guitar", "keys"]],
      ["D", "guide", ["guide"]],
    ],
  );
  assert.equal(selectTimingTrack(options, "D", "guide")?.id, "guide");
  assert.equal(selectTimingTrack(options, "C", "guide")?.id, "solo");
  assert.equal(
    selectTimingTrack(options, "E", undefined, "D")?.id,
    "multitrack",
  );
  assert.equal(
    selectTimingTrack(options, "D", "multitrack:D")?.id,
    "multitrack",
  );
  assert.equal(selectTimingTrack([], "D"), undefined);
});
