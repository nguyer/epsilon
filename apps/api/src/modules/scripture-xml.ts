import { DOMParser, type Element } from "@xmldom/xmldom";

const english =
  "Genesis|Exodus|Leviticus|Numbers|Deuteronomy|Joshua|Judges|Ruth|1 Samuel|2 Samuel|1 Kings|2 Kings|1 Chronicles|2 Chronicles|Ezra|Nehemiah|Esther|Job|Psalms|Proverbs|Ecclesiastes|Song of Songs|Isaiah|Jeremiah|Lamentations|Ezekiel|Daniel|Hosea|Joel|Amos|Obadiah|Jonah|Micah|Nahum|Habakkuk|Zephaniah|Haggai|Zechariah|Malachi|Matthew|Mark|Luke|John|Acts|Romans|1 Corinthians|2 Corinthians|Galatians|Ephesians|Philippians|Colossians|1 Thessalonians|2 Thessalonians|1 Timothy|2 Timothy|Titus|Philemon|Hebrews|James|1 Peter|2 Peter|1 John|2 John|3 John|Jude|Revelation".split(
    "|",
  );
const spanish =
  "Génesis|Éxodo|Levítico|Números|Deuteronomio|Josué|Jueces|Rut|1 Samuel|2 Samuel|1 Reyes|2 Reyes|1 Crónicas|2 Crónicas|Esdras|Nehemías|Ester|Job|Salmos|Proverbios|Eclesiastés|Cantares|Isaías|Jeremías|Lamentaciones|Ezequiel|Daniel|Oseas|Joel|Amós|Abdías|Jonás|Miqueas|Nahúm|Habacuc|Sofonías|Hageo|Zacarías|Malaquías|Mateo|Marcos|Lucas|Juan|Hechos|Romanos|1 Corintios|2 Corintios|Gálatas|Efesios|Filipenses|Colosenses|1 Tesalonicenses|2 Tesalonicenses|1 Timoteo|2 Timoteo|Tito|Filemón|Hebreos|Santiago|1 Pedro|2 Pedro|1 Juan|2 Juan|3 Juan|Judas|Apocalipsis".split(
    "|",
  );

export function scriptureBookAliases(number: number, name: string) {
  return [...new Set([english[number - 1], spanish[number - 1]])].filter(
    (alias) => alias && alias !== name,
  );
}

function elements(parent: Element, name: string) {
  return Array.from(parent.getElementsByTagName(name)).filter(
    (element) => element.parentNode === parent,
  );
}

function numberOf(element: Element) {
  const value = Number(element.getAttribute("number"));
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export type ScriptureVerse = { number: number; text: string };

export function parseScripture(
  xml: string,
  language: string,
  titleFallback: string,
) {
  if (/<!DOCTYPE/i.test(xml)) throw new Error("Unsupported Bible XML");
  const root = new DOMParser({
    onError: (level, message) => {
      if (level !== "warning") throw new Error(message);
    },
  }).parseFromString(
    xml.replace(/^\uFEFF/, ""),
    "application/xml",
  ).documentElement;
  if (!root || root.tagName.toLowerCase() !== "bible")
    throw new Error("Unsupported Bible XML");

  const names = language === "es" ? spanish : english;
  const books = new Map<
    number,
    { name: string; chapters: Map<number, ScriptureVerse[]> }
  >();
  for (const element of Array.from(root.getElementsByTagName("book"))) {
    const number = numberOf(element);
    if (!number) continue;
    const chapters = new Map<number, ScriptureVerse[]>();
    for (const chapter of elements(element, "chapter")) {
      const number = numberOf(chapter);
      if (!number) continue;
      const verses = new Map<number, ScriptureVerse>();
      for (const verse of elements(chapter, "verse")) {
        const number = numberOf(verse);
        const text = (verse.textContent ?? "").replace(/\s+/g, " ").trim();
        if (number && text) verses.set(number, { number, text });
      }
      if (verses.size)
        chapters.set(
          number,
          [...verses.values()].sort((a, b) => a.number - b.number),
        );
    }
    if (chapters.size)
      books.set(number, {
        name:
          element.getAttribute("name")?.trim().slice(0, 100) ||
          names[number - 1] ||
          (language === "es" ? `Libro ${number}` : `Book ${number}`),
        chapters,
      });
  }
  if (!books.size) throw new Error("Bible XML contains no verses");
  return {
    title:
      root.getAttribute("translation")?.trim().slice(0, 150) || titleFallback,
    books,
  };
}

export function versesInScriptureRange(
  chapters: Map<number, ScriptureVerse[]> | undefined,
  {
    chapter,
    first,
    endChapter,
    last,
  }: { chapter: number; first?: number; endChapter: number; last?: number },
) {
  if (!chapters || chapter > endChapter) return;
  const start = first ?? chapters.get(chapter)?.[0]?.number;
  const end = last ?? chapters.get(endChapter)?.at(-1)?.number;
  if (
    start === undefined ||
    end === undefined ||
    (chapter === endChapter && start > end) ||
    !chapters.get(chapter)?.some(({ number }) => number === start) ||
    !chapters.get(endChapter)?.some(({ number }) => number === end)
  )
    return;
  const included = [...chapters.keys()]
    .filter((number) => number >= chapter && number <= endChapter)
    .sort((a, b) => a - b);
  if (included.length !== endChapter - chapter + 1) return;
  return included.flatMap((number) =>
    chapters
      .get(number)!
      .filter(
        (verse) =>
          (number !== chapter || verse.number >= start) &&
          (number !== endChapter || verse.number <= end),
      )
      .map((verse) => ({ chapter: number, ...verse })),
  );
}
