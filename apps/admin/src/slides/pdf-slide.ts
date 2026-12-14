import type { PDFDocumentProxy } from "pdfjs-dist";
import { openPdf } from "../pdf-document";

type PdfSource = string | Blob;
const documents = new Map<
  PdfSource,
  {
    task: Promise<ReturnType<typeof openPdf>>;
    readers: number;
  }
>();

export async function withSlidePdf<T>(
  source: PdfSource,
  use: (pdf: PDFDocumentProxy) => Promise<T> | T,
): Promise<T> {
  let entry = documents.get(source);
  if (!entry) {
    entry = {
      task: (async () =>
        openPdf(
          typeof source === "string"
            ? source
            : new Uint8Array(await source.arrayBuffer()),
        ))(),
      readers: 0,
    };
    documents.set(source, entry);
  }
  entry.readers++;
  try {
    return await use(await (await entry.task).promise);
  } finally {
    if (--entry.readers === 0) {
      documents.delete(source);
      void entry.task.then((task) => task.destroy()).catch(() => {});
    }
  }
}

export async function renderSlidePdf(
  source: PdfSource,
  pageNumber: number,
  maxDimension: number,
  signal: AbortSignal,
) {
  return withSlidePdf(source, async (pdf) => {
    signal.throwIfAborted();
    const page = await pdf.getPage(pageNumber);
    signal.throwIfAborted();
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: maxDimension / Math.max(size.width, size.height),
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const render = page.render({ canvas, viewport });
    const cancel = () => render.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await render.promise;
      return canvas;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  });
}
