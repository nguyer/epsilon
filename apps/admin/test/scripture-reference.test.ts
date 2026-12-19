import assert from "node:assert/strict";
import { test } from "node:test";
import { parseScriptureReference } from "../src/slides/scripture-reference";

const books = [
  { name: "Juan", aliases: ["John"], number: 43, chapters: [3, 4] },
  { name: "1 Juan", aliases: ["1 John"], number: 62, chapters: [1] },
  { name: "Génesis", number: 1, chapters: [1] },
  {
    name: "1 Corintios",
    aliases: ["1 Corinthians"],
    number: 46,
    chapters: [13],
  },
];

test("resolves a book, chapter and verse range in either language", () => {
  const john = { book: 43, chapter: 3, endChapter: 3, first: 16, last: 18 };
  assert.deepEqual(parseScriptureReference("John 3:16–18", books), john);
  assert.deepEqual(parseScriptureReference("  JUAN 3 : 16 - 18 ", books), john);
  assert.deepEqual(parseScriptureReference("1 John 1:4", books), {
    book: 62,
    chapter: 1,
    endChapter: 1,
    first: 4,
    last: 4,
  });
  assert.equal(parseScriptureReference("Genesis 1:1", books)?.book, 1);
});

test("rejects unknown books and chapters, reversed ranges and incomplete references", () => {
  for (const input of [
    "Acts 3:16",
    "John 5:16",
    "John 3:18–16",
    "John 3:0",
    "John 3:",
  ]) {
    assert.equal(parseScriptureReference(input, books), undefined);
  }
});

test("resolves common abbreviations with optional periods and spacing", () => {
  assert.deepEqual(parseScriptureReference("Jn 3:16–18", books), {
    book: 43,
    chapter: 3,
    endChapter: 3,
    first: 16,
    last: 18,
  });
  for (const input of ["1 Cor 13:4–7", "1 Cor. 13:4-7", "1Co 13:4–7"]) {
    assert.deepEqual(parseScriptureReference(input, books), {
      book: 46,
      chapter: 13,
      endChapter: 13,
      first: 4,
      last: 7,
    });
  }
  assert.equal(parseScriptureReference("1 Jn 1:4", books)?.book, 62);
  assert.equal(parseScriptureReference("Gn. 1:1", books)?.book, 1);
});

test("parses cross-chapter ranges and rejects reversed or unavailable chapters", () => {
  assert.deepEqual(parseScriptureReference("Jn 3:36–4:3", books), {
    book: 43,
    chapter: 3,
    endChapter: 4,
    first: 36,
    last: 3,
  });
  for (const invalid of ["Jn 4:3–3:36", "Jn 3:36–5:3", "Jn 3:36–4:0"]) {
    assert.equal(parseScriptureReference(invalid, books), undefined);
  }
});

test("recognizes a complete chapter and a complete chapter range", () => {
  const chapters = {
    book: 43,
    chapter: 3,
    endChapter: 4,
    first: undefined,
    last: undefined,
  };
  assert.deepEqual(parseScriptureReference("John 3", books), {
    ...chapters,
    endChapter: 3,
  });
  assert.deepEqual(parseScriptureReference("John 3–4", books), chapters);
  assert.deepEqual(parseScriptureReference("Jn 3 - 4", books), chapters);
  for (const invalid of ["John 4–3", "John 3–5", "John 3–", "John 3–4:2"]) {
    assert.equal(parseScriptureReference(invalid, books), undefined);
  }
});
