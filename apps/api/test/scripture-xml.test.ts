import assert from "node:assert/strict";
import { test } from "node:test";
import { parseScripture } from "../src/modules/scripture-xml.js";

test("indexes actual verse numbers and uses translated book names when XML omits them", () => {
  const bible = parseScripture(
    `\uFEFF<?xml version="1.0"?>
    <bible translation="Example RVR">
      <testament name="New">
        <book number="43">
          <chapter number="3">
            <verse number="17">Segundo</verse>
            <verse number="15">La luz &amp; la vida.</verse>
            <verse number="16"> </verse>
          </chapter>
        </book>
        <book number="44" name="Acts as supplied">
          <chapter number="1"><verse number="1"> Sample   text </verse></chapter>
        </book>
      </testament>
    </bible>`,
    "es",
    "Spanish",
  );
  assert.equal(bible.title, "Example RVR");
  assert.equal(bible.books.get(43)?.name, "Juan");
  assert.deepEqual(bible.books.get(43)?.chapters.get(3), [
    { number: 15, text: "La luz & la vida." },
    { number: 17, text: "Segundo" },
  ]);
  assert.equal(bible.books.get(44)?.name, "Acts as supplied");
  assert.equal(bible.books.get(44)?.chapters.get(1)?.[0]?.text, "Sample text");
});

test("rejects foreign XML, external entity declarations, and translations without verses", () => {
  for (const xml of [
    "<something/>",
    '<!DOCTYPE bible SYSTEM "https://example.invalid/entity"><bible/>',
    '<bible><book number="43"><chapter number="3"/></book></bible>',
  ]) {
    assert.throws(() => parseScripture(xml, "en", "English"));
  }
});
