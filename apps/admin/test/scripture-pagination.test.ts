import assert from "node:assert/strict";
import { test } from "node:test";
import { scriptureSlides } from "../src/slides/scripture-pagination";

const passage = [
  { number: 16, text: "First line/Second line/Third line" },
  { number: 17, text: "Fourth line" },
  { number: 18, text: "Fifth line" },
];

test("splits at the line limit and labels each slide with the verses shown", () => {
  assert.deepEqual(
    scriptureSlides(passage, "John 3", "Test KJV", 2, false, (text) =>
      text.split("/"),
    ),
    [
      { text: "First line\nSecond line", reference: "John 3:16 · Test KJV" },
      { text: "Third line\nFourth line", reference: "John 3:16–17 · Test KJV" },
      { text: "Fifth line", reference: "John 3:18 · Test KJV" },
    ],
  );
});

test("keeps each verse on its own slide even when it needs a smaller font", () => {
  const slides = scriptureSlides(
    passage,
    "John 3",
    "Test KJV",
    2,
    true,
    (text, scale) =>
      scale > 1 ? [text.replaceAll("/", " ")] : text.split("/"),
  );
  assert.equal(slides.length, 3);
  assert.equal(slides[0].text, "First line Second line Third line");
  assert.equal(slides[1].reference, "John 3:17 · Test KJV");
});

test("a Scripture reference can omit the translation name", () => {
  assert.deepEqual(
    scriptureSlides(passage.slice(1), "John 3", undefined, 2, false, (text) => [
      text,
    ]),
    [{ text: "Fourth line\nFifth line", reference: "John 3:17–18" }],
  );
});

test("adds superscript verse numbers once, even when a verse spans slides", () => {
  assert.deepEqual(
    scriptureSlides(
      passage,
      "John 3",
      undefined,
      2,
      false,
      (text, _scale, prefix) => (prefix + text).split("/"),
      { showVerseNumbers: true, hideFirstVerseNumber: false },
    ),
    [
      {
        text: "¹⁶\u202fFirst line\nSecond line",
        reference: "John 3:16",
      },
      { text: "Third line\n¹⁷\u202fFourth line", reference: "John 3:16–17" },
      { text: "¹⁸\u202fFifth line", reference: "John 3:18" },
    ],
  );
});

test("keeps a multi-digit superscript when fitting a long verse on one slide", () => {
  const slides = scriptureSlides(
    [{ number: 109, text: "An unusually long verse" }],
    "Psalm 119",
    undefined,
    1,
    true,
    (text, _scale, prefix) => [prefix + text, "Another line"],
    { showVerseNumbers: true, hideFirstVerseNumber: false },
  );
  assert.deepEqual(slides, [
    { text: "¹⁰⁹\u202fAn unusually long verse", reference: "Psalm 119:109" },
  ]);
});

function wrapAt(width: number) {
  return (text: string, scale: number, prefix: string): string[] => {
    const lines: string[] = [];
    let line = prefix;
    for (const word of text.trim().split(/\s+/u)) {
      const next = line && line !== prefix ? line + " " + word : line + word;
      if (line && line !== prefix && next.length > width * scale) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  };
}

test("smart boundaries keep a verse intact and use sentence endings inside a long verse", () => {
  const slides = scriptureSlides(
    [
      { number: 4, text: "A complete verse." },
      { number: 5, text: "First sentence. A second sentence follows." },
    ],
    "John 3",
    undefined,
    1,
    false,
    wrapAt(28),
    { smartBoundaries: true },
  );
  assert.deepEqual(slides, [
    { text: "A complete verse.", reference: "John 3:4" },
    { text: "First sentence.", reference: "John 3:5" },
    { text: "A second sentence follows.", reference: "John 3:5" },
  ]);
});

test("smart boundaries recognize semicolons and quotation edges without cutting apostrophes", () => {
  const slides = scriptureSlides(
    [
      {
        number: 4,
        text: "She didn't leave; he said, “Come home,” and waited.",
      },
    ],
    "John 3",
    undefined,
    1,
    false,
    wrapAt(17),
    { smartBoundaries: true },
  );
  assert.deepEqual(
    slides.map(({ text }) => text),
    ["She didn't leave;", "he said,", "“Come home,”", "and waited."],
  );
});

test("smart boundaries can fit a verse with at most a modest width increase", () => {
  const verse = [{ number: 16, text: "He told them to go." }];
  const slides = scriptureSlides(
    verse,
    "John 3",
    undefined,
    1,
    false,
    wrapAt(18),
    { smartBoundaries: true },
  );
  assert.deepEqual(slides, [
    { text: "He told them to go.", reference: "John 3:16" },
  ]);
});

test("a sentence with no usable boundary stays on one slide with its verse number", () => {
  const slides = scriptureSlides(
    [
      {
        number: 16,
        text: "This line extends well beyond the width of one line",
      },
    ],
    "John 3",
    undefined,
    1,
    false,
    wrapAt(16),
    {
      smartBoundaries: true,
      showVerseNumbers: true,
      hideFirstVerseNumber: false,
    },
  );
  assert.equal(slides.length, 1);
  assert.ok(slides[0].text.startsWith("¹⁶\u202f"));
  assert.equal(
    slides[0].text.replace(/\n/g, " "),
    "¹⁶\u202fThis line extends well beyond the width of one line",
  );
});

test("slides label the exact chapter and verse range when a passage crosses chapters", () => {
  const verses = [
    { chapter: 3, number: 36, text: "Last of chapter three." },
    { chapter: 4, number: 1, text: "First of chapter four." },
    { chapter: 4, number: 2, text: "Second of chapter four." },
  ];
  for (const smartBoundaries of [false, true]) {
    const slides = scriptureSlides(
      verses,
      "John",
      undefined,
      2,
      false,
      (text) => [text],
      { smartBoundaries },
    );
    assert.deepEqual(slides, [
      {
        text: "Last of chapter three.\nFirst of chapter four.",
        reference: "John 3:36–4:1",
      },
      { text: "Second of chapter four.", reference: "John 4:2" },
    ]);
  }
  assert.deepEqual(
    scriptureSlides(verses, "John", undefined, 2, true, (text) => [text]).map(
      ({ reference }) => reference,
    ),
    ["John 3:36", "John 4:1", "John 4:2"],
  );
});

test("smart pagination treats the same verse number in different chapters as distinct verses", () => {
  const slides = scriptureSlides(
    [
      { chapter: 1, number: 1, text: "First." },
      { chapter: 2, number: 1, text: "Second." },
    ],
    "John",
    undefined,
    2,
    false,
    (text, _scale, prefix) => [prefix + text],
    {
      smartBoundaries: true,
      showVerseNumbers: true,
      hideFirstVerseNumber: false,
    },
  );
  assert.deepEqual(slides, [
    { text: "¹\u202fFirst.\n¹\u202fSecond.", reference: "John 1:1–2:1" },
  ]);
});

test("hides verse numbers only when they open a slide, in either pagination mode", () => {
  const verses = [
    { number: 16, text: "First." },
    { number: 17, text: "Second." },
    { number: 18, text: "Third." },
  ];
  for (const smartBoundaries of [false, true]) {
    const slides = scriptureSlides(
      verses,
      "John 3",
      undefined,
      2,
      false,
      (text, _scale, prefix) => [prefix + text],
      { smartBoundaries, showVerseNumbers: true },
    );
    assert.deepEqual(slides, [
      { text: "First.\n¹⁷ Second.", reference: "John 3:16–17" },
      { text: "Third.", reference: "John 3:18" },
    ]);
  }
});

test("keeps the number when a verse starts after a continuation from a previous slide", () => {
  const slides = scriptureSlides(
    passage.slice(0, 2),
    "John 3",
    undefined,
    2,
    false,
    (text, _scale, prefix) => (prefix + text).split("/"),
    { showVerseNumbers: true },
  );
  assert.deepEqual(
    slides.map(({ text }) => text),
    ["First line\nSecond line", "Third line\n¹⁷ Fourth line"],
  );
});

test("a Spanish continuation quote stays with the first words of its verse", () => {
  for (const mark of ["»", "» "]) {
    const slides = scriptureSlides(
      [
        {
          number: 1,
          text: mark + "Esta es una frase mucho más larga. Otra frase.",
        },
      ],
      "Juan 3",
      "",
      1,
      false,
      wrapAt(12),
      { language: "es", smartBoundaries: true },
    );
    assert.ok(slides[0].text.startsWith(mark + "Esta"));
    assert.ok(slides.every((s) => s.text.trim() !== "»"));
  }
});
