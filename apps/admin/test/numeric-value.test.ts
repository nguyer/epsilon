import { test } from "node:test";
import assert from "node:assert/strict";
import { numericDraft, commitNumericDraft } from "../src/slides/numeric-value";
test("numeric fields accept exact angles and decimals without committing incomplete typing", () => {
  assert.equal(numericDraft("90", 0, 360), 90);
  assert.equal(numericDraft("2.35", 0, 30, 2), 2.35);
  assert.equal(numericDraft("0.", 0, 30, 2), null);
  assert.equal(numericDraft("", 0, 360), null);
  assert.equal(numericDraft("-", 0, 360), null);
  assert.equal(numericDraft("361", 0, 360), null);
  assert.equal(numericDraft("56.5", 24, 100), null);
  assert.equal(commitNumericDraft("", 90, 0, 360), 90);
  assert.equal(commitNumericDraft("400", 90, 0, 360), 360);
  assert.equal(commitNumericDraft("bad", 90, 0, 360), 90);
  assert.equal(commitNumericDraft("0.35", 4, 0, 30, 2), 0.35);
});
