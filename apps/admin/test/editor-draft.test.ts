import { test } from "node:test";
import assert from "node:assert/strict";
import { EditorDraft } from "../src/editor-draft";
test("resource reloads preserve arrangement edits and accept untouched server fields", () => {
  const base = {
    name: "Default",
    chart: "Original",
    durationText: "",
    musicalKey: "G",
    playbackGainDb: 0,
  };
  const draft = new EditorDraft("arrangement-a", base);
  draft.edit({
    ...draft.value,
    chart: "Unsaved chords",
    musicalKey: "D",
    playbackGainDb: -3,
  });
  // Part changes refresh the same editable fields, without changing the draft.
  assert.equal(draft.receive("arrangement-a", { ...base }), false);
  assert.equal(draft.value.chart, "Unsaved chords");
  assert.equal(draft.value.musicalKey, "D");
  assert.equal(draft.changed, true);
  // An uploaded track can infer duration while the chart is still being edited.
  draft.receive("arrangement-a", { ...base, durationText: "4:30" });
  assert.equal(draft.value.durationText, "4:30");
  assert.equal(draft.value.chart, "Unsaved chords");
  // If the user edited duration too, their value must win.
  draft.edit({ ...draft.value, durationText: "5:" });
  draft.receive("arrangement-a", { ...base, durationText: "4:45" });
  assert.equal(draft.value.durationText, "5:");
  assert.equal(draft.changed, true);
});
test("successful saves clear only saved changes, failed saves keep drafts and discard restores the latest baseline", () => {
  const base = { title: "Original", author: "Author" };
  const draft = new EditorDraft("song", base);
  draft.edit({ ...base, title: "New title" });
  const sent = { ...draft.value };
  // An edit made after sending is not silently marked saved.
  draft.edit({ ...sent, author: "New author" });
  draft.saved(sent);
  assert.equal(draft.changed, true);
  assert.equal(draft.value.author, "New author");
  draft.receive("song", sent);
  assert.equal(draft.value.author, "New author");
  draft.discard();
  assert.deepEqual(draft.value, sent);
  assert.equal(draft.changed, false);
  draft.edit({ ...sent, title: "Retry this" });
  // A failed request supplies no saved checkpoint; receiving unchanged data cannot erase it.
  draft.receive("song", sent);
  assert.equal(draft.changed, true);
  assert.equal(draft.value.title, "Retry this");
  draft.saved(draft.value);
  assert.equal(draft.changed, false);
  draft.receive("another-song", { title: "Another song", author: "" });
  assert.deepEqual(draft.value, { title: "Another song", author: "" });
  assert.equal(draft.changed, false);
});
