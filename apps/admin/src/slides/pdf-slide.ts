import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;
const documents = new Map<
  string,
  {
    task: ReturnType<typeof getDocument>;
    readers: number;
  }
>();

export async function withSlidePdf<T>(
  url: string,
  use: (pdf: PDFDocumentProxy) => Promise<T> | T,
): Promise<T> {
  let entry = documents.get(url);
  if (!entry) {
    entry = {
      task: getDocument({
        url,
        cMapUrl: "/assets/pdfjs/cmaps/",
        standardFontDataUrl: "/assets/pdfjs/standard_fonts/",
        wasmUrl: "/assets/pdfjs/wasm/",
        iccUrl: "/assets/pdfjs/iccs/",
      }),
      readers: 0,
    };
    documents.set(url, entry);
  }
  entry.readers++;
  try {
    return await use(await entry.task.promise);
  } finally {
    if (--entry.readers === 0) {
      documents.delete(url);
      void entry.task.destroy().catch(() => {});
    }
  }
}

export async function renderSlidePdf(
  url: string,
  pageNumber: number,
  maxDimension: number,
  signal: AbortSignal,
) {
  return withSlidePdf(url, async (pdf) => {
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
