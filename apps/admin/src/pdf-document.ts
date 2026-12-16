import type { PdfAccidental } from "./pdf-song-layout";
import {
  getDocument,
  GlobalWorkerOptions,
  OPS,
  Util,
  type PDFPageProxy,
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

// Secuencias paints accidentals as filled vector outlines instead of text.
// The two outlines in this export have distinct dimensions and path layouts.
export async function readSecuenciasAccidentals(
  page: PDFPageProxy,
): Promise<PdfAccidental[]> {
  const viewport = page.getViewport({ scale: 1 });
  const { fnArray, argsArray } = await page.getOperatorList();
  const marks: PdfAccidental[] = [];
  let transform = viewport.transform;
  const stack: number[][] = [];
  for (const [index, op] of fnArray.entries()) {
    const args = argsArray[index];
    if (op === OPS.save) stack.push(transform);
    if (op === OPS.restore) transform = stack.pop() ?? viewport.transform;
    if (op === OPS.transform) transform = Util.transform(transform, args);
    if (op !== OPS.constructPath || args?.[0] !== OPS.eoFill || !args[2])
      continue;
    const outlineLength = args[1]?.[0]?.length;
    if (outlineLength !== 200 && outlineLength !== 405) continue;
    const [left, top, right, bottom] = args[2];
    const a: [number, number] = [left, top];
    const b: [number, number] = [right, bottom];
    Util.applyTransform(a, transform);
    Util.applyTransform(b, transform);
    const height = Math.abs(a[1] - b[1]);
    const aspect = Math.abs(a[0] - b[0]) / height;
    if (height < 3.5 || height > 8) continue;
    const sharp = outlineLength === 200;
    if (Math.abs(aspect - (sharp ? 0.65 : 0.53)) > 0.04) continue;
    marks.push({
      x: Math.min(a[0], b[0]),
      y: Math.max(a[1], b[1]) + height * 0.62,
      text: sharp ? "#" : "b",
    });
  }
  return marks;
}
