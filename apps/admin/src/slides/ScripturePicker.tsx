import { appStorage } from "../platform/preferences";
import { useEffect, useRef, useState } from "react";
import { slideTextBox, type SlideStyle } from "@church/slides-model";
import { getLanguage, localizeMessage, t } from "../i18n";
import { useBrowserBoolean } from "../browser-setting";
import {
  parseScriptureReference,
  scriptureRangeLabel,
  type ScriptureBook,
} from "./scripture-reference";
import { Modal } from "./Modal";
import { scriptureSlides, type ScriptureSlide } from "./scripture-pagination";
import { textAppearance } from "./text-style";

type Translation = { id: string; title: string; language: string };
type Catalog = {
  installed: Translation[];
  defaultLanguage: string;
  languages: {
    code: string;
    label: string;
    translations: { id: string; label: string }[];
  }[];
};
const lastTranslationKey = "epsilon.slides.lastScriptureTranslation";
const lastPassageKey = "epsilon.slides.lastScripturePassage";
type LastPassage = {
  book: number;
  chapter: number;
  endChapter?: number;
  reference?: string;
  first: number;
  last: number;
  lines: number;
  oneVerse: boolean;
};
function readLastPassage(): Partial<LastPassage> {
  try {
    const saved = JSON.parse(appStorage().getItem(lastPassageKey) ?? "null");
    if (saved && typeof saved === "object") return saved;
  } catch {}
  return {};
}
type Verse = { number: number; text: string; chapter?: number };

async function request<T>(
  token: string,
  path: string,
  options?: RequestInit,
): Promise<T> {
  const response = await fetch("/api/slides/scripture" + path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...options?.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message ?? t("Scripture could not be loaded."));
  }
  return response.json();
}

function useScripture<T>(token: string, path: string | null) {
  const [result, setResult] = useState<{
    path: string;
    value?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (path == null) return;
    const controller = new AbortController();
    void request<T>(token, path, { signal: controller.signal }).then(
      (value) => {
        if (!controller.signal.aborted) setResult({ path, value });
      },
      (error: Error) => {
        if (!controller.signal.aborted)
          setResult({ path, error: error.message });
      },
    );
    return () => controller.abort();
  }, [token, path]);
  return path === result?.path ? result : undefined;
}

function wrapPassage(style: SlideStyle, language: string) {
  const context = document.createElement("canvas").getContext("2d");
  const font = textAppearance(style);
  if (context) {
    context.font = `${font.fontStyle} ${font.fontWeight} ${style.fontSize}px ${font.fontFamily}`;
  }
  // Match the slide's 1280px design width and reserve its text-box padding.
  const width =
    slideTextBox(style).width -
    (style.textBackgroundOpacity ? 0.24 * style.fontSize : 0);
  const segmenter = new Intl.Segmenter(
    Intl.DisplayNames.supportedLocalesOf([
      /^[a-z]{2,3}$/.test(language) ? language : "und",
    ])[0],
    { granularity: "word" },
  );
  return (text: string, scale: number, prefix: string) => {
    if (!context) return [prefix + text];
    const fits = (value: string) =>
      context.measureText(style.allCaps ? value.toLocaleUpperCase() : value)
        .width <=
      width * scale;
    const lines: string[] = [];
    let line = prefix;
    // Keep the verse number with the first text segment.
    for (const { segment } of segmenter.segment(text.trimStart())) {
      const startsLine = !line || line === prefix;
      if (
        !startsLine &&
        !/^\s|^[\p{P}]/u.test(segment) &&
        !fits(line + segment)
      ) {
        lines.push(line.trimEnd());
        line = "";
      }
      if ((!line || startsLine) && !fits(line + segment.trimStart())) {
        for (const character of segment.trimStart()) {
          if (line && line !== prefix && !fits(line + character)) {
            lines.push(line);
            line = "";
          }
          line += character;
        }
      } else line += line ? segment : segment.trimStart();
    }
    if (line !== prefix && line.trim()) lines.push(line.trimEnd());
    return lines;
  };
}

export function ScripturePicker({
  token,
  style,
  remaining,
  close,
  choose,
}: {
  token: string;
  style: SlideStyle;
  remaining: number;
  close: () => void;
  choose: (slides: ScriptureSlide[]) => void;
}) {
  const catalogRequest = useScripture<Catalog>(token, "");
  const catalog = catalogRequest?.value;
  const [added, setAdded] = useState<Translation[]>([]);
  const translations = [...(catalog?.installed ?? []), ...added];
  const [translationId, setTranslationId] = useState(() => {
    try {
      return appStorage().getItem(lastTranslationKey) ?? "";
    } catch {
      return "";
    }
  });
  const [includeTranslation, setIncludeTranslation] = useBrowserBoolean(
    "epsilon.slides.scriptureIncludeTranslation",
    false,
  );
  const [showVerseNumbers, setShowVerseNumbers] = useBrowserBoolean(
    "epsilon.slides.scriptureShowVerseNumbers",
    true,
  );
  const [hideFirstVerseNumber, setHideFirstVerseNumber] = useBrowserBoolean(
    "epsilon.slides.scriptureHideFirstVerseNumber",
    true,
  );
  const [smartBoundaries, setSmartBoundaries] = useBrowserBoolean(
    "epsilon.slides.scriptureSmartBoundaries",
    true,
  );
  const translation =
    translations.find(({ id }) => id === translationId) ??
    translations.find(
      ({ language }) => language === catalog?.defaultLanguage,
    ) ??
    translations[0];
  const translationPath =
    translation && `/translations/${encodeURIComponent(translation.id)}/books`;
  const booksRequest = useScripture<ScriptureBook[]>(
    token,
    translationPath ?? null,
  );
  const books = booksRequest?.value;
  const [lastPassage] = useState(readLastPassage);
  const [bookNumber, setBookNumber] = useState(lastPassage.book ?? 0);
  const book = books?.find(({ number }) => number === bookNumber) ?? books?.[0];
  const [chapterNumber, setChapterNumber] = useState(lastPassage.chapter ?? 0);
  const chapter = book?.chapters.includes(chapterNumber)
    ? chapterNumber
    : book?.chapters[0];
  const [endChapterNumber, setEndChapterNumber] = useState(
    lastPassage.endChapter ?? 0,
  );
  const endChapter =
    chapter &&
    endChapterNumber >= chapter &&
    book?.chapters.includes(endChapterNumber)
      ? endChapterNumber
      : chapter;
  const crossesChapters = endChapter !== chapter;
  const bookPath = book && `${translationPath}/${book.number}`;
  const versePath =
    bookPath && chapter ? `${bookPath}/chapters/${chapter}` : null;
  const versesRequest = useScripture<Verse[]>(token, versePath);
  const endVersesRequest = useScripture<Verse[]>(
    token,
    crossesChapters && bookPath ? `${bookPath}/chapters/${endChapter}` : null,
  );
  const verses = versesRequest?.value;
  const endVerses = crossesChapters ? endVersesRequest?.value : verses;
  const [start, setStart] = useState(lastPassage.first ?? 0),
    [end, setEnd] = useState(lastPassage.last ?? 0);
  const [referenceInput, setReferenceInput] = useState<string | null>(
    lastPassage.reference ?? null,
  );
  const hasReference = !!referenceInput?.trim();
  const parsedReference =
    referenceInput && books
      ? parseScriptureReference(referenceInput, books)
      : undefined;
  const wholeChapters =
    !!parsedReference && parsedReference.first === undefined;
  const first =
    (!wholeChapters
      ? verses?.find(({ number }) => number === start)?.number
      : undefined) ?? verses?.[0]?.number;
  const minEnd = crossesChapters ? 1 : (first ?? 0);
  const last = wholeChapters
    ? endVerses?.at(-1)?.number
    : (endVerses?.find(({ number }) => number === end && number >= minEnd)
        ?.number ?? (crossesChapters ? endVerses?.[0]?.number : first));
  const displayFirst = verses ? first : start;
  const displayLast = endVerses ? last : end;
  const selectedReference =
    book && chapter && endChapter && displayFirst && displayLast
      ? `${book.name} ${scriptureRangeLabel(chapter, displayFirst, endChapter, displayLast)}`
      : "";
  const referenceError =
    hasReference &&
    (!parsedReference ||
      (!wholeChapters &&
        ((!!verses && first !== parsedReference.first) ||
          (!!endVerses && last !== parsedReference.last))));
  const [lines, setLines] = useState(
    lastPassage.lines ?? style.linesPerSlide ?? 4,
  );
  const [oneVerse, setOneVerse] = useState(lastPassage.oneVerse === true);

  const [installing, setInstalling] = useState(false);
  const [locale, setLocale] = useState("");
  const language =
    catalog?.languages.find(
      ({ code }) => code === (locale || catalog.defaultLanguage),
    ) ?? catalog?.languages[0];
  const [variant, setVariant] = useState("");
  const available = language?.translations.filter(
    ({ id }) => !translations.some((item) => item.id === id),
  );
  const variantId =
    available?.find(({ id }) => id === variant)?.id ?? available?.[0]?.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function clearReference() {
    setReferenceInput(null);
    setError("");
  }
  function enterReference(value: string) {
    setReferenceInput(value);
    setError("");
    const match = books && parseScriptureReference(value, books);
    if (!match) return;
    setBookNumber(match.book);
    setChapterNumber(match.chapter);
    setEndChapterNumber(match.endChapter);
    setStart(match.first ?? 0);
    setEnd(match.last ?? 0);
  }
  function resetRange() {
    setEndChapterNumber(0);
    setStart(0);
    setEnd(0);
    clearReference();
  }
  function selectTranslation(id: string) {
    setTranslationId(id);
    setBookNumber(0);
    setChapterNumber(0);
    resetRange();
  }
  async function install() {
    if (!variantId) return;
    setError("");
    setBusy(true);
    try {
      const next = await request<Translation>(token, "/translations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: variantId }),
      });
      setAdded((items) =>
        items.some(({ id }) => id === next.id) ? items : [...items, next],
      );
      selectTranslation(next.id);
      setInstalling(false);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const rangeStart = parsedReference ? parsedReference.first : first;
    const rangeEnd = parsedReference ? parsedReference.last : last;
    if (
      busy ||
      !translation ||
      !book ||
      !chapter ||
      !endChapter ||
      !bookPath ||
      !versePath ||
      !canAdd ||
      (!wholeChapters && (!rangeStart || !rangeEnd))
    )
      return;
    setBusy(true);
    setError("");
    try {
      let passage: Verse[];
      if (crossesChapters) {
        const query = new URLSearchParams({
          chapter: String(chapter),
          endChapter: String(endChapter),
        });
        if (!wholeChapters) {
          query.set("first", String(rangeStart));
          query.set("last", String(rangeEnd));
        }
        passage = await request<Verse[]>(token, `${bookPath}/passage?${query}`);
      } else {
        const chapterVerses =
          verses ?? (await request<Verse[]>(token, versePath));
        if (wholeChapters) passage = chapterVerses;
        else {
          if (
            !rangeStart ||
            !rangeEnd ||
            !chapterVerses.some(({ number }) => number === rangeStart) ||
            !chapterVerses.some(({ number }) => number === rangeEnd)
          )
            return;
          passage = chapterVerses.filter(
            ({ number }) => number >= rangeStart && number <= rangeEnd,
          );
        }
      }
      const passageFirst = passage[0];
      const passageLast = passage.at(-1);
      if (!passageFirst || !passageLast) return;
      await document.fonts.ready;
      const slides = scriptureSlides(
        passage,
        crossesChapters ? book.name : `${book.name} ${chapter}`,
        includeTranslation ? translation.title : undefined,
        lines,
        oneVerse,
        wrapPassage(style, translation.language),
        {
          showVerseNumbers,
          hideFirstVerseNumber,
          smartBoundaries,
          language: translation.language,
        },
      );
      if (
        slides.length > remaining ||
        slides.some(({ text }) => text.length > 2000)
      ) {
        setError(
          t(
            "This passage is too long for the available slides. Choose a shorter range or adjust the line limit.",
          ),
        );
      } else {
        choose(slides);
        try {
          appStorage().setItem(lastTranslationKey, translation.id);
          const passage: LastPassage = {
            book: book.number,
            chapter,
            endChapter,
            first: passageFirst.number,
            last: passageLast.number,
            ...(wholeChapters && {
              reference: `${book.name} ${chapter}${crossesChapters ? `–${endChapter}` : ""}`,
            }),
            lines,
            oneVerse,
          };
          appStorage().setItem(lastPassageKey, JSON.stringify(passage));
        } catch {}
      }
    } catch {
      setError(t("Scripture could not be loaded."));
    } finally {
      setBusy(false);
    }
  }

  const addingTranslation = installing || (!!catalog && !translation);
  const canAdd = hasReference
    ? !referenceError && !versesRequest?.error && !endVersesRequest?.error
    : !!first && !!last;
  const referenceField = useRef<HTMLInputElement>(null);
  const focusedReference = useRef(false);
  useEffect(() => {
    if (
      !books ||
      addingTranslation ||
      busy ||
      focusedReference.current ||
      (!selectedReference && !versesRequest?.error)
    )
      return;
    const field = referenceField.current;
    if (!field) return;
    field.focus();
    field.select();
    focusedReference.current = true;
  }, [books, addingTranslation, busy, selectedReference, versesRequest?.error]);
  const message =
    error ||
    catalogRequest?.error ||
    booksRequest?.error ||
    versesRequest?.error ||
    endVersesRequest?.error;
  const languageNames = new Intl.DisplayNames(getLanguage(), {
    type: "language",
    fallback: "none",
  });
  return (
    <Modal
      title={t(addingTranslation ? "Add a translation" : "Scripture slide")}
      close={close}
      busy={busy}
      className="scripture-picker"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (addingTranslation) void install();
          else void add();
        }}
      >
        {catalog &&
          (addingTranslation ? (
            <div className="scripture-fields">
              <label>
                {t("Language")}
                <select
                  value={language?.code}
                  disabled={busy}
                  onChange={(event) => {
                    setLocale(event.target.value);
                    setVariant("");
                    setError("");
                  }}
                >
                  {catalog.languages.map(({ code, label }) => (
                    <option key={code} value={code}>
                      {(/^[a-z]{2,3}$/.test(code)
                        ? languageNames.of(code)
                        : undefined) ?? label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t("Translation")}
                <select
                  value={variantId ?? ""}
                  disabled={busy || !variantId}
                  onChange={(event) => setVariant(event.target.value)}
                >
                  {!variantId && (
                    <option value="">
                      {t("No translations available to add")}
                    </option>
                  )}
                  {available?.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : (
            <div className="scripture-fields">
              <div className="scripture-translation">
                <label>
                  {t("Translation")}
                  <select
                    value={translation?.id}
                    onChange={(event) => selectTranslation(event.target.value)}
                  >
                    {translations.map(({ id, title }) => (
                      <option key={id} value={id}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    setError("");
                    setInstalling(true);
                  }}
                >
                  {t("Add a translation")}
                </button>
              </div>
              <label className="scripture-reference-field">
                {t("Scripture reference")}
                <input
                  ref={referenceField}
                  type="text"
                  value={referenceInput ?? selectedReference}
                  placeholder={t("John 3:16–18")}
                  disabled={!books || busy}
                  aria-invalid={referenceError || undefined}
                  onChange={(event) => enterReference(event.target.value)}
                />
              </label>
              <label
                className={
                  crossesChapters ? "scripture-reference-field" : undefined
                }
              >
                {t("Book")}
                <select
                  value={book?.number ?? ""}
                  disabled={!books}
                  onChange={(event) => {
                    setBookNumber(Number(event.target.value));
                    setChapterNumber(0);
                    resetRange();
                  }}
                >
                  {books?.map(({ number, name }) => (
                    <option key={number} value={number}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t(crossesChapters ? "Start chapter" : "Chapter")}
                <select
                  value={chapter ?? ""}
                  disabled={!book}
                  onChange={(event) => {
                    setChapterNumber(Number(event.target.value));
                    resetRange();
                  }}
                >
                  {book?.chapters.map((number) => (
                    <option key={number}>{number}</option>
                  ))}
                </select>
              </label>
              <label>
                {t("Start verse")}
                <select
                  value={displayFirst || ""}
                  disabled={!verses?.length}
                  onChange={(event) => {
                    const number = Number(event.target.value);
                    setStart(number);
                    if (
                      wholeChapters ||
                      (!crossesChapters && (last ?? 0) < number)
                    )
                      setEnd(
                        crossesChapters
                          ? (last ?? 0)
                          : Math.max(number, last ?? number),
                      );
                    clearReference();
                  }}
                >
                  {!verses?.length && (
                    <option value={displayFirst || ""}>
                      {displayFirst || "—"}
                    </option>
                  )}
                  {verses?.map(({ number }) => (
                    <option key={number}>{number}</option>
                  ))}
                </select>
              </label>
              {crossesChapters && (
                <label>
                  {t("End chapter")}
                  <select
                    value={endChapter}
                    onChange={(event) => {
                      setEndChapterNumber(Number(event.target.value));
                      setEnd(0);
                      clearReference();
                    }}
                  >
                    {book?.chapters
                      .filter((number) => number >= (chapter ?? 0))
                      .map((number) => (
                        <option key={number}>{number}</option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                {t("End verse")}
                <select
                  value={displayLast || ""}
                  disabled={!endVerses?.length}
                  onChange={(event) => {
                    setEnd(Number(event.target.value));
                    clearReference();
                  }}
                >
                  {!endVerses?.length && (
                    <option value={displayLast || ""}>
                      {displayLast || "—"}
                    </option>
                  )}
                  {endVerses
                    ?.filter(({ number }) => number >= minEnd)
                    .map(({ number }) => (
                      <option key={number}>{number}</option>
                    ))}
                </select>
              </label>
              <label>
                {t("Maximum lines per slide")}
                <select
                  value={lines}
                  onChange={(event) => {
                    setLines(Number(event.target.value));
                    setError("");
                  }}
                >
                  {Array.from({ length: 8 }, (_, i) => (
                    <option key={i}>{i + 1}</option>
                  ))}
                </select>
              </label>
              <label className="scripture-one-verse">
                {t("Include translation name")}
                <input
                  type="checkbox"
                  checked={includeTranslation}
                  onChange={(event) =>
                    setIncludeTranslation(event.target.checked)
                  }
                />
              </label>
              <label className="scripture-one-verse">
                {t("Show verse numbers")}
                <input
                  type="checkbox"
                  checked={showVerseNumbers}
                  onChange={(event) => {
                    setShowVerseNumbers(event.target.checked);
                    setError("");
                  }}
                />
              </label>
              <label className="scripture-one-verse">
                {t("Hide opening verse number")}
                <input
                  type="checkbox"
                  checked={hideFirstVerseNumber}
                  disabled={!showVerseNumbers}
                  onChange={(event) => {
                    setHideFirstVerseNumber(event.target.checked);
                    setError("");
                  }}
                />
              </label>
              <label className="scripture-one-verse">
                {t("Smart slide boundaries")}
                <input
                  type="checkbox"
                  checked={smartBoundaries}
                  disabled={oneVerse}
                  onChange={(event) => {
                    setSmartBoundaries(event.target.checked);
                    setError("");
                  }}
                />
              </label>
              <label className="scripture-one-verse">
                {t("One verse per slide")}
                <input
                  type="checkbox"
                  checked={oneVerse}
                  onChange={(event) => {
                    setOneVerse(event.target.checked);
                    setError("");
                  }}
                />
              </label>
            </div>
          ))}
        {message && <div role="alert">{localizeMessage(message)}</div>}
        <div className="modal-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              if (installing && translation) {
                setInstalling(false);
                setError("");
              } else close();
            }}
          >
            {t("Cancel")}
          </button>
          <button
            type="submit"
            disabled={busy || (addingTranslation ? !variantId : !canAdd)}
          >
            {busy && addingTranslation
              ? t("Downloading translation…")
              : t(addingTranslation ? "Add translation" : "Add slides")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
