import { t as tr } from "../i18n";
import "@fontsource/barlow/latin-100.css";
import "@fontsource/barlow/latin-100-italic.css";
import "@fontsource/barlow/latin-200.css";
import "@fontsource/barlow/latin-200-italic.css";
import "@fontsource/barlow/latin-300.css";
import "@fontsource/barlow/latin-300-italic.css";
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-400-italic.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-500-italic.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow/latin-600-italic.css";
import "@fontsource/barlow/latin-700.css";
import "@fontsource/barlow/latin-700-italic.css";
import "@fontsource/barlow/latin-800.css";
import "@fontsource/barlow/latin-800-italic.css";
import "@fontsource/barlow/latin-900.css";
import "@fontsource/barlow/latin-900-italic.css";
import { useContext, useLayoutEffect, useEffect, useRef } from "react";
import { PresentationAssets, slideFont } from "./preparation";
import { type SlideMedia, type SlideStyle } from "@church/slides-model";
import { MediaLayer, SlideBackground } from "./SlideBackground";
import { PdfSlide } from "./PdfSlide";
import { mediaUrl } from "@church/slides-model";
import { textAppearance } from "./text-style";
import "./media.css";
export function SlideCanvas({
  text,
  style,
  blank = false,
  label,
  editable = false,
  onChange,
  media,
  playMedia = false,
  mutedMedia = false,
}: {
  media?: SlideMedia;
  playMedia?: boolean;
  mutedMedia?: boolean;
  text: string;
  style: SlideStyle;
  blank?: boolean;
  label: string;
  editable?: boolean;
  onChange?: (text: string) => void;
}) {
  const prepared = useContext(PresentationAssets);
  const font = slideFont(style);
  const pdfUrl = media?.kind === "pdf" ? mediaUrl(media) : undefined;
  const pdfSource =
    pdfUrl &&
    (prepared?.get(pdfUrl)?.source ?? (prepared === null ? pdfUrl : undefined));
  const fontFamily = font && prepared?.get(font)?.source;
  const box = useRef<HTMLDivElement>(null),
    content = useRef<HTMLSpanElement>(null),
    textLayout = useRef<HTMLDivElement>(null),
    textViewport = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (editable && content.current && content.current.textContent !== text)
      content.current.textContent = text;
  }, [text, editable]);
  useEffect(() => {
    if (!box.current || !textLayout.current || !textViewport.current) return;
    const fit = () => {
      if (!box.current || !textLayout.current || !textViewport.current) return;
      const scale = box.current.clientWidth / 1280;
      let size = style.fontSize * scale;
      textLayout.current.style.fontSize = `${size}px`;
      while (
        (textLayout.current.scrollHeight >
          textViewport.current.clientHeight + 1 ||
          textLayout.current.scrollWidth >
            textViewport.current.clientWidth + 1) &&
        size > 8 * scale
      ) {
        size -= Math.max(0.1, scale);
        textLayout.current.style.fontSize = `${size}px`;
      }
    };
    const observer = new ResizeObserver(fit);
    observer.observe(box.current);
    let active = true;
    fit();
    // A webfont can change line widths after the first paint.
    void document.fonts?.ready.then(() => {
      if (active) fit();
    });
    const fontLoaded = () => {
      if (active) fit();
    };
    document.fonts?.addEventListener("loadingdone", fontLoaded);
    return () => {
      active = false;
      observer.disconnect();
      document.fonts?.removeEventListener("loadingdone", fontLoaded);
    };
  }, [
    text,
    blank,
    style.fontSize,
    style.font,
    fontFamily,
    style.bold,
    style.fontWeight,
    style.italic,
    style.lineHeight,
    style.shrinkWithoutWrapping,
    style.allCaps,
    style.textOutline,
    style.outlineWidth,
    style.textBackgroundOpacity,
    editable,
  ]);
  function changed() {
    if (content.current) {
      const originalTransform = content.current.style.textTransform;
      content.current.style.textTransform = "none";
      const raw = content.current.innerText.replace(/\r\n/g, "\n");
      content.current.style.textTransform = originalTransform;
      if (raw.length > 2000) content.current.innerText = raw.slice(0, 2000);
      onChange?.(raw.slice(0, 2000));
    }
  }
  const hasText = !blank && text.trim().length > 0;
  return (
    <div
      ref={box}
      className={`slide-canvas ${editable ? "slide-canvas-editable" : ""}`}
      role={editable ? "group" : "img"}
      aria-label={label}
      style={{
        background:
          blank ||
          media?.kind === "video" ||
          style.backgroundMedia?.kind === "video"
            ? "#000000"
            : style.background,
        color: style.foreground,
        textAlign: style.align,
      }}
    >
      {!blank && (
        <SlideBackground
          media={media?.kind === "video" ? undefined : style.backgroundMedia}
          color={media?.kind === "video" ? "#000" : style.background}
          playing={playMedia}
        />
      )}
      {!blank && media?.kind === "pdf" && pdfSource && (
        <PdfSlide source={pdfSource} page={media.page} large={playMedia} />
      )}
      {!blank && media && media.kind !== "pdf" && (
        <MediaLayer
          key={media.id}
          media={media}
          background={false}
          playing={playMedia}
          silent={mutedMedia}
        />
      )}
      {!blank && (hasText || editable) && (
        <div className="slide-text" ref={textViewport}>
          <div
            ref={textLayout}
            className="slide-text-layout"
            style={{
              lineHeight: style.lineHeight ?? 1.25,
              whiteSpace: style.shrinkWithoutWrapping ? "pre" : undefined,
              overflowWrap: style.shrinkWithoutWrapping ? "normal" : undefined,
            }}
          >
            <span
              style={{
                ...textAppearance(
                  hasText ? style : { ...style, textBackgroundOpacity: 0 },
                ),
                ...(fontFamily && fontFamily !== font ? { fontFamily } : {}),
              }}
              ref={content}
              contentEditable={editable ? "plaintext-only" : undefined}
              suppressContentEditableWarning
              role={editable ? "textbox" : undefined}
              aria-label={editable ? tr("Slide text") : undefined}
              aria-multiline={editable ? true : undefined}
              tabIndex={editable ? 0 : undefined}
              onInput={editable ? changed : undefined}
              onPaste={
                editable
                  ? (e) => {
                      e.preventDefault();
                      const selection = window.getSelection();
                      if (!selection?.rangeCount) return;
                      const range = selection.getRangeAt(0);
                      if (
                        !content.current?.contains(
                          range.commonAncestorContainer,
                        )
                      )
                        return;
                      range.deleteContents();
                      const node = document.createTextNode(
                        e.clipboardData.getData("text/plain"),
                      );
                      range.insertNode(node);
                      range.setStartAfter(node);
                      range.collapse(true);
                      selection.removeAllRanges();
                      selection.addRange(range);
                      changed();
                    }
                  : undefined
              }
            >
              {editable ? undefined : blank ? "" : text}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
