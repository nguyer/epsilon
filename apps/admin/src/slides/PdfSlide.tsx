import { useEffect, useRef, useState } from "react";
import { t as tr } from "../i18n";

export function PdfSlide({
  source,
  fallbackSource,
  page,
  large,
  onReady,
  onAspectRatio,
}: {
  source: string | Blob;
  fallbackSource?: string;
  page: number;
  large: boolean;
  onReady?: () => void;
  onAspectRatio?: (ratio: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const ready = useRef(onReady);
  ready.current = onReady;
  const aspect = useRef(onAspectRatio);
  aspect.current = onAspectRatio;
  useEffect(() => {
    setFailed(false);
    const controller = new AbortController();
    void import("./pdf-slide")
      .then(async ({ renderSlidePdf }) => {
        const render = (input: string | Blob) =>
          renderSlidePdf(input, page, large ? 1920 : 480, controller.signal);
        try {
          return await render(source);
        } catch (error) {
          controller.signal.throwIfAborted();
          if (!fallbackSource) throw error;
          return render(fallbackSource);
        }
      })
      .then((pageCanvas) => {
        const canvas = canvasRef.current;
        if (!canvas || controller.signal.aborted) return;
        canvas.width = pageCanvas.width;
        canvas.height = pageCanvas.height;
        canvas.getContext("2d")?.drawImage(pageCanvas, 0, 0);
        if (canvas.width && canvas.height)
          aspect.current?.(canvas.width / canvas.height);
        ready.current?.();
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
          ready.current?.();
        }
      });
    return () => controller.abort();
  }, [source, fallbackSource, page, large]);
  return (
    <>
      {failed && (
        <span className="media-error" role="status">
          {tr("This PDF page could not be displayed.")}
        </span>
      )}
      <canvas
        ref={canvasRef}
        className="slide-media pdf-slide-page"
        aria-hidden="true"
        hidden={failed}
      />
    </>
  );
}
