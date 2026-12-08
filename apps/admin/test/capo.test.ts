import { test } from "node:test";
import assert from "node:assert/strict";
import { transposeChord, capoLine, capoKey } from "../src/musician/capo";
import { parseChart, layoutChart } from "../src/musician/chord-chart";
test("capo lowers shapes, supports negative frets, slash bass and chord qualities", () => {
  assert.equal(capoLine("[D]Words [A/C#]here", 2), "[C]Words [G/B]here");
  assert.equal(capoLine("[C]Words [G/B]here", -2), "[D]Words [A/C#]here");
  assert.equal(transposeChord("F#m7(b5)/C#", -2), "Em7(b5)/B");
  assert.equal(transposeChord("B♭sus4/F", 2, true), "Csus4/G");
  assert.equal(transposeChord("C", -1), "B");
  assert.equal(transposeChord("B", 1), "C");
  for (const unknown of ["N.C.", "MUTE", "Coro", "Bridge", "%", "1"])
    assert.equal(transposeChord(unknown, 2), unknown);
});
test("display transposition preserves lyrics, instructions, repeats and chord alignment", () => {
  const chart =
    "[Verso]\n[D]Sing [A/C#]now\n{comment: Stay in D}\n{soc}\n[D]Again\n{eoc}\n{chorus}\n{start_of_tab}\nD|--0--\n{end_of_tab}";
  const original = parseChart(chart),
    changed = parseChart(chart, 2, "D");
  assert.deepEqual(
    changed.map((r) => r.text),
    original.map((r) => r.text),
  );
  const line = changed.find((r) => r.text === "Sing now")!;
  assert.equal(line.chords, "C    G/B");
  assert.equal(line.chords!.indexOf("G/B"), line.text.indexOf("now"));
  assert.equal(
    changed.filter((r) => r.text === "Again" && r.chords === "C").length,
    2,
  );
  assert.deepEqual(parseChart(chart), original);
  assert.notEqual(
    layoutChart(chart, 800, 600).signature,
    layoutChart(chart, 800, 600, 2).signature,
  );
});
test("capo selections are isolated by service and set-list entry", () => {
  const selections = { [capoKey("service1", "item1")]: 3 };
  assert.equal(selections[capoKey("service1", "item1")], 3);
  assert.equal(selections[capoKey("service2", "item1")] ?? 0, 0);
  assert.equal(selections[capoKey("service1", "item2")] ?? 0, 0);
});

test("specific keys and capo numbers stay in sync, including flat source keys", async () => {
  const { displayedKey, capoForKey } = await import("../src/musician/capo");
  assert.equal(capoForKey("D", "C"), 2);
  assert.equal(capoForKey("C", "D"), 10);
  assert.equal(displayedKey("Db", 0), "C#");
  assert.equal(capoForKey("Db", "B"), 2);
  for (const original of ["C", "D", "Eb", "F#", "Bb"]) {
    for (let capo = 0; capo <= 12; capo++) {
      const key = displayedKey(original, capo);
      assert.equal(
        displayedKey(original, capoForKey(original, key, capo)),
        key,
      );
      assert.equal(capoForKey(original, key, capo), capo);
    }
  }
});

test("a scheduled key transposes chart chords before the personal capo offset", () => {
  assert.equal(
    capoLine("[G]Sing [D/F#]again", 0, "Bb", "G"),
    "[Bb]Sing [F/A]again",
  );
  assert.equal(
    capoLine("[G]Sing [D/F#]again", 3, "Bb", "G"),
    "[G]Sing [D/F#]again",
  );
  assert.equal(capoLine("[C#]Sing", 0, "Db", "C#"), "[Db]Sing");
});

test("accidentals follow the capo shapes and chromatic notes use common chord spellings", () => {
  assert.equal(
    capoLine("[Gm]First [Dm]second [Bb/D]third", 1, "Bb", "Bb"),
    "[F#m]First [C#m]second [A/C#]third",
  );
  assert.equal(
    capoLine("[Fm]First [Cm]second [Ab/C]third [A]fourth", 0, "F", "E"),
    "[F#m]First [C#m]second [A/C#]third [Bb]fourth",
  );
  assert.equal(
    capoLine("[C]Sing [F/A]again", 0, "Db", "C"),
    "[Db]Sing [Gb/Bb]again",
  );
  assert.equal(
    capoLine("[Gbm]As written [A/Db]", 0, "F", "F"),
    "[Gbm]As written [A/Db]",
  );
});
