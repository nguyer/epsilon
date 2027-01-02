import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  arrangementInput,
  selectableKeys,
  songInput,
  type SongInput,
} from "@church/music-model";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { uploadForm } from "./api";
import { UploadBar } from "./UploadProgress";
import { createBrowserId } from "./browser-id";
import { AppIcon } from "./AppIcon";
import { t as tr } from "./i18n";
import {
  createPdfSongDraft,
  isSecuenciasPage,
  type PdfSongDraft,
  type PdfSongPage,
} from "./pdf-song-layout";
import { Modal } from "./slides/Modal";

type ImportResult = { songId: string; arrangementId: string };

async function extractPages(pdf: PDFDocumentProxy): Promise<PdfSongPage[]> {
  const context = document.createElement("canvas").getContext("2d");
  const pages: PdfSongPage[] = [];
  let secuencias = false;
  const { readSecuenciasAccidentals } = await import("./pdf-document");
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale: 1 });
    const { items, styles } = await page.getTextContent();
    const extracted: PdfSongPage = {
      width: viewport.width,
      runs: items.flatMap((item) => {
        if (!("str" in item) || !item.str.trim()) return [];
        const [a, b, , , left, top] = item.transform;
        const [x, y] = viewport.convertToViewportPoint(left, top);
        const [endX, endY] = viewport.convertToViewportPoint(left + a, top + b);
        // Omit vertical decorative labels and footers from the text layout.
        if (endX <= x || Math.abs(endY - y) > Math.abs(endX - x)) return [];
        let advances: number[] | undefined;
        if (context) {
          context.font = `16px ${styles[item.fontName]?.fontFamily || "sans-serif"}`;
          let width = 0;
          const offsets = Array.from(item.str, (character) => {
            const offset = width;
            width += context.measureText(character).width;
            return offset;
          });
          if (width)
            advances = offsets.map((offset) => (offset / width) * item.width);
        }
        return [
          {
            text: item.str,
            x,
            y,
            width: item.width,
            height: item.height,
            font: item.fontName,
            advances,
          },
        ];
      }),
    };
    if (number === 1) secuencias = isSecuenciasPage(extracted);
    if (secuencias)
      extracted.accidentals = await readSecuenciasAccidentals(page);
    pages.push(extracted);
  }
  return pages;
}

function PdfPreview({ pdf }: { pdf: PDFDocumentProxy }) {
  const [number, setNumber] = useState(1);
  const [error, setError] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    let render: { cancel: () => void } | undefined;
    setError(false);
    void pdf
      .getPage(number)
      .then(async (page) => {
        if (cancelled || !canvas.current) return;
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(1.6, 900 / base.width),
        });
        const target = canvas.current;
        target.width = viewport.width;
        target.height = viewport.height;
        const job = page.render({ canvas: target, viewport });
        render = job;
        await job.promise;
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [pdf, number]);
  return (
    <>
      <div className="pdf-song-pagination">
        <button
          type="button"
          className="secondary"
          aria-label={tr("Previous page")}
          disabled={number === 1}
          onClick={() => setNumber(number - 1)}
        >
          <AppIcon name="back" />
        </button>
        <span>{tr("Page {v0} of {v1}", { v0: number, v1: pdf.numPages })}</span>
        <button
          type="button"
          className="secondary"
          aria-label={tr("Next page")}
          disabled={number === pdf.numPages}
          onClick={() => setNumber(number + 1)}
        >
          <AppIcon name="forward" />
        </button>
      </div>
      <section className="pdf-song-preview" aria-label={tr("Original PDF")}>
        {error && (
          <p role="alert">{tr("This PDF page could not be displayed.")}</p>
        )}
        <canvas ref={canvas} hidden={error} />
      </section>
    </>
  );
}

export function ImportSongPdf({
  initialFile,
  target,
  close,
  imported,
}: {
  initialFile: File;
  target:
    | { songId: string }
    | {
        folderId: string | null;
        songFields: Pick<SongInput, "title" | "author" | "ccli">;
      };
  close: () => void;
  imported: (result: ImportResult) => void;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [file, setFile] = useState(initialFile);
  const [draft, setDraft] = useState<PdfSongDraft>();
  const [percent, setPercent] = useState<number>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const existingSong = "songId" in target;
  const [arrangementName, setArrangementName] = useState("");
  const importId = useRef("");
  const reading = !draft && !error;
  const busy = reading || saving;
  const read = useEffectEvent(
    async (
      selected: File,
      job: { cancelled: boolean; destroy?: () => Promise<void> },
    ) => {
      if (
        !/\.pdf$/iu.test(selected.name) &&
        selected.type !== "application/pdf"
      ) {
        setError(tr("Choose a PDF file."));
        return;
      }
      if (selected.size > 100 * 1024 * 1024) {
        setError(tr("File exceeds the upload size limit."));
        return;
      }
      try {
        const { openPdf } = await import("./pdf-document");
        const bytes = new Uint8Array(await selected.arrayBuffer());
        if (job.cancelled) return;
        const loading = openPdf(bytes);
        job.destroy = () => loading.destroy();
        const document = await loading.promise;
        const candidate = createPdfSongDraft(
          await extractPages(document),
          selected.name,
        );
        if (job.cancelled) return;
        if (candidate.skippedPages === document.numPages || !candidate.chart) {
          setError(
            tr(
              "No selectable song text was found. Scanned PDFs are not supported by this importer.",
            ),
          );
          await loading.destroy();
          return;
        }
        importId.current = createBrowserId();
        setPdf(document);
        setDraft(
          existingSong
            ? candidate
            : {
                ...candidate,
                title: target.songFields.title.trim() || candidate.title,
                author: target.songFields.author.trim() || candidate.author,
                ccli: target.songFields.ccli.trim() || candidate.ccli,
              },
        );
      } catch {
        if (!job.cancelled) {
          setError(
            tr(
              "Could not read this PDF. Check that it opens without a password.",
            ),
          );
          await job.destroy?.().catch(() => {});
        }
      }
    },
  );

  useEffect(() => {
    const job: { cancelled: boolean; destroy?: () => Promise<void> } = {
      cancelled: false,
    };
    void read(file, job);
    return () => {
      job.cancelled = true;
      void job.destroy?.().catch(() => {});
    };
  }, [file]);

  async function save() {
    if (!draft || busy) return;
    const arrangement = arrangementInput.safeParse({
      ...draft,
      name: arrangementName || (existingSong ? draft.title : "Default"),
    });
    const song = songInput.safeParse(draft);
    if (!arrangement.success || (!existingSong && !song.success)) {
      setError(tr("Check the song title, arrangement and key before saving."));
      return;
    }
    setPercent(undefined);
    setSaving(true);
    setError("");
    try {
      const body = new FormData();
      body.append(
        "metadata",
        JSON.stringify({
          importId: importId.current,
          arrangement: arrangement.data,
          ...(existingSong
            ? { songId: target.songId }
            : { song: song.data, folderId: target.folderId }),
        }),
      );
      body.append(
        "file",
        new Blob([file], { type: "application/pdf" }),
        file.name,
      );
      imported(
        await uploadForm<ImportResult>("/songs/import-pdf", body, setPercent),
      );
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={tr("Import PDF")}
      close={close}
      busy={saving}
      className="pdf-song-import"
    >
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {reading ? (
        <p role="status">{tr("Reading PDF…")}</p>
      ) : !draft || !pdf ? (
        <label>
          {tr("Digital PDF")}
          <input
            type="file"
            accept=".pdf,application/pdf"
            onChange={(event) => {
              const selected = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (selected) {
                setError("");
                setFile(selected);
              }
            }}
          />
        </label>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="pdf-song-review">
            <PdfPreview pdf={pdf} />
            <fieldset className="pdf-song-draft" disabled={saving}>
              {existingSong ? (
                <label>
                  {tr("Arrangement name")}
                  <input
                    value={arrangementName}
                    placeholder={draft.title}
                    maxLength={200}
                    onChange={(event) => setArrangementName(event.target.value)}
                  />
                </label>
              ) : (
                <div className="grid">
                  <label>
                    {tr("Title")}
                    <input
                      required
                      value={draft.title}
                      maxLength={200}
                      onChange={(event) =>
                        setDraft({ ...draft, title: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    {tr("Author")}
                    <input
                      value={draft.author}
                      maxLength={200}
                      onChange={(event) =>
                        setDraft({ ...draft, author: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    {tr("CCLI number")}
                    <input
                      value={draft.ccli}
                      maxLength={40}
                      onChange={(event) =>
                        setDraft({ ...draft, ccli: event.target.value })
                      }
                    />
                  </label>
                </div>
              )}
              <div className="grid">
                <label>
                  {tr("Key")}
                  <select
                    required
                    value={draft.musicalKey}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        musicalKey: event.target
                          .value as PdfSongDraft["musicalKey"],
                      })
                    }
                  >
                    <option value="">{tr("Choose key")}</option>
                    {selectableKeys.map((key) => (
                      <option key={key}>{key}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {tr("Tempo (BPM)")}
                  <input
                    type="number"
                    min={20}
                    max={300}
                    value={draft.bpm ?? ""}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        bpm: event.target.value
                          ? event.target.valueAsNumber
                          : null,
                      })
                    }
                  />
                </label>
                <label>
                  {tr("Meter")}
                  <select
                    value={draft.timeSignature}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        timeSignature: event.target
                          .value as PdfSongDraft["timeSignature"],
                      })
                    }
                  >
                    {["2/4", "3/4", "4/4", "6/8", "9/8", "12/8"].map(
                      (meter) => (
                        <option key={meter}>{meter}</option>
                      ),
                    )}
                  </select>
                </label>
              </div>
              {draft.skippedPages > 0 && (
                <p>
                  {tr(
                    "Some pages had no selectable text. Review the draft against the original PDF.",
                  )}
                </p>
              )}
              {draft.hasChords && (
                <p>
                  {tr(
                    "Check chord placement against the original PDF before saving.",
                  )}
                </p>
              )}
              <label className="pdf-song-chart-field">
                {tr("ChordPro chart")}
                <textarea
                  className="chart"
                  rows={14}
                  value={draft.chart}
                  maxLength={100000}
                  onChange={(event) =>
                    setDraft({ ...draft, chart: event.target.value })
                  }
                />
              </label>
            </fieldset>
          </div>
          {saving && <UploadBar name={file.name} percent={percent} />}
          <div className="modal-actions">
            <button
              className="secondary"
              type="button"
              disabled={saving}
              onClick={close}
            >
              {tr("Cancel")}
            </button>
            <button disabled={saving} aria-busy={saving}>
              {saving ? tr("Saving…") : tr("Save import")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
