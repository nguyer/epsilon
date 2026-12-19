export type ScriptureBook = {
  number: number;
  name: string;
  aliases?: string[];
  chapters: number[];
};

// The Bible XML catalog uses these book numbers for the 66-book canon.
const abbreviations: Partial<Record<number, string[]>> = {
  1: ["Gen", "Ge", "Gn"],
  2: ["Ex", "Exod", "Éx"],
  3: ["Lev", "Lv"],
  4: ["Num", "Nu", "Nm"],
  5: ["Deut", "Deu", "Dt"],
  6: ["Josh", "Jos"],
  7: ["Judg", "Jdg", "Jue"],
  8: ["Ru", "Rt"],
  9: ["1 Sam", "1 Sa", "1 Sm", "1 S"],
  10: ["2 Sam", "2 Sa", "2 Sm", "2 S"],
  11: ["1 Kgs", "1 Ki", "1 Re", "1 R"],
  12: ["2 Kgs", "2 Ki", "2 Re", "2 R"],
  13: ["1 Chron", "1 Chr", "1 Cr"],
  14: ["2 Chron", "2 Chr", "2 Cr"],
  15: ["Ezra", "Ezr", "Esd"],
  16: ["Neh", "Ne"],
  17: ["Est", "Esth"],
  18: ["Jb"],
  19: ["Ps", "Psa", "Pss", "Sal"],
  20: ["Prov", "Pr", "Prv"],
  21: ["Eccl", "Ecc", "Ecl", "Ec"],
  22: ["Song", "Song of Sol", "Cant", "Cnt"],
  23: ["Isa", "Is"],
  24: ["Jer", "Jr"],
  25: ["Lam", "Lm"],
  26: ["Ezek", "Eze", "Ez"],
  27: ["Dan", "Dn"],
  28: ["Hos", "Os"],
  29: ["Jl"],
  30: ["Am"],
  31: ["Obad", "Ob", "Abd"],
  32: ["Jon", "Jnh"],
  33: ["Mic", "Miq"],
  34: ["Nah", "Na"],
  35: ["Hab", "Hbq"],
  36: ["Zeph", "Zep", "Sof"],
  37: ["Hag", "Hg"],
  38: ["Zech", "Zec", "Zac"],
  39: ["Mal"],
  40: ["Matt", "Mat", "Mt"],
  41: ["Mk", "Mrk", "Mar", "Mr", "Mc"],
  42: ["Lk", "Luk", "Luc", "Lc"],
  43: ["Jn", "Jhn", "Joh"],
  44: ["Act", "Hch", "Hech"],
  45: ["Rom", "Ro", "Rm"],
  46: ["1 Cor", "1 Co"],
  47: ["2 Cor", "2 Co"],
  48: ["Gal", "Ga"],
  49: ["Eph", "Ef"],
  50: ["Phil", "Php", "Flp", "Fil"],
  51: ["Col"],
  52: ["1 Thess", "1 Th", "1 Tes", "1 Ts"],
  53: ["2 Thess", "2 Th", "2 Tes", "2 Ts"],
  54: ["1 Tim", "1 Ti", "1 Tm"],
  55: ["2 Tim", "2 Ti", "2 Tm"],
  56: ["Tit", "Tt"],
  57: ["Phlm", "Phm", "Flm"],
  58: ["Heb", "He", "Hb"],
  59: ["Jas", "Jam", "Sant", "Stg", "St"],
  60: ["1 Pet", "1 Pe", "1 P"],
  61: ["2 Pet", "2 Pe", "2 P"],
  62: ["1 Jn", "1 Jhn", "1 Joh"],
  63: ["2 Jn", "2 Jhn", "2 Joh"],
  64: ["3 Jn", "3 Jhn", "3 Joh"],
  65: ["Jud", "Jds"],
  66: ["Rev", "Apoc", "Ap"],
};

function normalizeBook(name: string) {
  return name
    .normalize("NFD")
    .replace(/[.\p{M}]/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^([1-3])(?=\p{L})/u, "$1 ");
}

export function parseScriptureReference(value: string, books: ScriptureBook[]) {
  const match =
    /^(.+?)\s+(\d+)(?:\s*:\s*(\d+)(?:\s*[-–—]\s*(?:(\d+)\s*:\s*)?(\d+))?|\s*[-–—]\s*(\d+))?$/u.exec(
      value.trim(),
    );
  if (!match) return;
  const name = normalizeBook(match[1]);
  const book =
    books.find((book) =>
      [book.name, ...(book.aliases ?? [])].some(
        (label) => normalizeBook(label) === name,
      ),
    ) ??
    books.find((book) =>
      abbreviations[book.number]?.some(
        (label) => normalizeBook(label) === name,
      ),
    );
  const chapter = Number(match[2]);
  const endChapter = Number(match[4] ?? match[6] ?? chapter);
  if (
    !book?.chapters.includes(chapter) ||
    !book.chapters.includes(endChapter) ||
    endChapter < chapter
  )
    return;
  const range = { book: book.number, chapter, endChapter };
  if (!match[3]) return { ...range, first: undefined, last: undefined };

  const first = Number(match[3]);
  const last = Number(match[5] ?? match[3]);
  if (
    first < 1 ||
    last < (endChapter === chapter ? first : 1) ||
    !Number.isSafeInteger(last)
  )
    return;
  return { ...range, first, last };
}

export function scriptureRangeLabel(
  chapter: number,
  first: number,
  endChapter: number,
  last: number,
) {
  if (chapter !== endChapter)
    return `${chapter}:${first}–${endChapter}:${last}`;
  return `${chapter}:${first}${first === last ? "" : `–${last}`}`;
}
