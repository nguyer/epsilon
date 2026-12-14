import {
  getDocument,
  GlobalWorkerOptions,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerSource from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw";

// The compatibility build supplies JavaScript methods older WebKit lacks.
// Keep the worker in the same precached module as the PDF reader. Starting a
// worker from a local blob needs no separate script fetch on an offline reload.
GlobalWorkerOptions.workerSrc = URL.createObjectURL(
  new Blob([workerSource], { type: "text/javascript" }),
);

export function openPdf(source: string | Uint8Array) {
  const cached = typeof source !== "string";
  return getDocument({
    ...(cached ? { data: source } : { url: source }),
    // Resolve decoder assets through the app page for saved PDFs.
    ...(cached ? { useWorkerFetch: false } : {}),
    cMapUrl: "/assets/pdfjs/cmaps/",
    standardFontDataUrl: "/assets/pdfjs/standard_fonts/",
    wasmUrl: "/assets/pdfjs/wasm/",
    iccUrl: "/assets/pdfjs/iccs/",
  });
}
