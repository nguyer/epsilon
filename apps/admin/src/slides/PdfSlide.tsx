import { useEffect, useRef, useState } from "react";
import { t as tr } from "../i18n";

export function PdfSlide({
  source,
  page,
  large,
}: {
  source: string;
  page: number;
  large: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    const controller = new AbortController();
    void import("./pdf-slide")
      .then(({ renderSlidePdf }) =>
        renderSlidePdf(source, page, large ? 1920 : 480, controller.signal),
      )
      .then((pageCanvas) => {
        const canvas = canvasRef.current;
        if (!canvas || controller.signal.aborted) return;
        canvas.width = pageCanvas.width;
        canvas.height = pageCanvas.height;
        canvas.getContext("2d")?.drawImage(pageCanvas, 0, 0);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [source, page, large]);
  return failed ? (
    <span className="media-error" role="status">
      {tr("This PDF page could not be displayed.")}
    </span>
  ) : (
    <canvas
      ref={canvasRef}
      className="slide-media pdf-slide-page"
      aria-hidden="true"
    />
  );
}
