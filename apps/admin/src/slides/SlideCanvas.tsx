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
import {
  useContext,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
} from "react";
import { PresentationAssets, slideFont } from "./preparation";
import {
  defaultStyle,
  type OutputState,
  type SlideMedia,
  type SlideStyle,
} from "@church/slides-model";
import {
  MediaLayer,
  SlideBackground,
  usePresentationAsset,
} from "./SlideBackground";
import { PdfSlide } from "./PdfSlide";
import { mediaUrl } from "@church/slides-model";
import { textAppearance } from "./text-style";
import "./media.css";
type SlideCanvasProps = {
  media?: SlideMedia;
  playMedia?: boolean;
  mutedMedia?: boolean;
  text: string;
  style: SlideStyle;
  blank?: boolean;
  blackoutTransition?: OutputState["blackoutTransition"];
  label: string;
  editable?: boolean;
  onChange?: (text: string) => void;
  cueKey?: string;
};
type ContentFrame = Pick<SlideCanvasProps, "media" | "text" | "style"> & {
  key: string;
  blank: boolean;
};

export function SlideCanvas(props: SlideCanvasProps) {
  const {
    text,
    style,
    media,
    blank = false,
    blackoutTransition,
    label,
    editable = false,
    playMedia = false,
    cueKey,
  } = props;
  const key = blank ? "blackout" : (cueKey ?? "current");
  const transitions = blackoutTransition ?? style;
  const frame = { key, style, text, media, blank };
  const [previous, setPrevious] = useState<ContentFrame>(frame);
  const [fade, setFade] = useState<{
    from: ContentFrame;
    to: string;
    duration: number;
    sequential: boolean;
    ready: boolean;
  } | null>(null);
  const contentTransition =
    transitions.contentTransition ?? defaultStyle.contentTransition;
  const duration =
    contentTransition === "cut"
      ? 0
      : (transitions.contentTransitionMs ?? defaultStyle.contentTransitionMs);

  if (previous.key !== key) {
    // Keep the old keyed layer mounted in the same commit as the new cue.
    // Capturing it after commit would reload its image or discard its PDF canvas.
    const from = fade && !fade.ready ? fade.from : previous;
    const animate =
      cueKey &&
      !editable &&
      from.key !== key &&
      duration > 0 &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPrevious(frame);
    setFade(
      animate
        ? {
            from,
            to: key,
            duration,
            sequential:
              contentTransition === "fade-through" && !from.blank && !blank,
            ready: blank || !media,
          }
        : null,
    );
  } else if (
    previous.style !== style ||
    previous.text !== text ||
    previous.media !== media
  ) {
    setPrevious(frame);
  }
  useEffect(() => {
    if (!fade?.ready) return;
    const timer = setTimeout(() => {
      setFade((current) => (current === fade ? null : current));
    }, fade.duration + 50);
    return () => clearTimeout(timer);
  }, [fade]);

  const backgroundTransition =
    transitions.backgroundTransition ?? defaultStyle.backgroundTransition;
  const backgroundMs =
    backgroundTransition === "cut"
      ? 0
      : (transitions.backgroundTransitionMs ??
        defaultStyle.backgroundTransitionMs);
  const activeFade = fade?.to === key ? fade : null;
  const delay = activeFade?.sequential ? activeFade.duration / 2 : 0;
  const phaseDuration = activeFade ? activeFade.duration - delay : undefined;
  return (
    <div
      className={`slide-canvas ${editable ? "slide-canvas-editable" : ""}`}
      role={editable ? "group" : "img"}
      aria-label={label}
      style={{
        background:
          blank ||
          backgroundTransition === "fade-through" ||
          media?.kind === "video" ||
          style.backgroundMedia?.kind === "video"
            ? "#000000"
            : style.background,
        color: style.foreground,
        textAlign: style.align,
      }}
    >
      <SlideBackground
        media={
          blank || media?.kind === "video" ? undefined : style.backgroundMedia
        }
        color={blank || media?.kind === "video" ? "#000000" : style.background}
        playing={playMedia}
        fadeMs={backgroundMs}
        sequential={backgroundTransition === "fade-through"}
        blackout={blank}
      />
      {[...(activeFade ? [activeFade.from] : []), frame]
        .filter((layer) => !layer.blank)
        .map((layer) => {
          const outgoing = layer.key !== key;
          return (
            <SlideContent
              key={layer.key}
              {...props}
              media={layer.media}
              text={layer.text}
              style={layer.style}
              editable={!outgoing && editable}
              mutedMedia={outgoing || props.mutedMedia}
              outgoing={outgoing}
              fadeClass={
                outgoing
                  ? activeFade?.ready
                    ? "slide-content-exiting"
                    : undefined
                  : activeFade?.ready
                    ? "slide-content-entering"
                    : activeFade
                      ? "slide-content-waiting"
                      : undefined
              }
              duration={phaseDuration}
              delay={outgoing ? undefined : delay}
              ready={
                outgoing
                  ? undefined
                  : () => {
                      setFade((current) =>
                        current?.to === key && !current.ready
                          ? { ...current, ready: true }
                          : current,
                      );
                    }
              }
            />
          );
        })}
    </div>
  );
}

function SlideContent({
  text,
  style,
  editable = false,
  onChange,
  media,
  playMedia = false,
  mutedMedia = false,
  cueKey,
  outgoing = false,
  fadeClass,
  duration,
  delay,
  ready,
}: SlideCanvasProps & {
  outgoing?: boolean;
  fadeClass?: string;
  duration?: number;
  delay?: number;
  ready?: () => void;
}) {
  const font = slideFont(style);
  const pdfUrl = media?.kind === "pdf" ? mediaUrl(media) : undefined;
  const pdf = usePresentationAsset(pdfUrl ?? "", !!cueKey);
  const fontAsset = usePresentationAsset(font ?? "", !!cueKey);
  const prepared = useContext(PresentationAssets);
  const pdfSource =
    pdfUrl &&
    (pdf?.pdfData ?? pdf?.source ?? (prepared === null ? pdfUrl : undefined));
  const pdfFallback = pdf?.pdfData && !prepared?.cacheOnly ? pdfUrl : undefined;
  const fontFamily = fontAsset?.source;
  const reportReady = useRef(ready);
  reportReady.current = ready;
  useEffect(() => {
    if (pdfUrl && !pdfSource && pdf) reportReady.current?.();
  }, [pdfUrl, pdfSource, pdf?.source]);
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
  const hasText = text.trim().length > 0;
  return (
    <div
      ref={box}
      className={`slide-content-layer ${fadeClass ?? ""}`}
      inert={outgoing}
      aria-hidden={outgoing || undefined}
      style={{
        color: style.foreground,
        textAlign: style.align,
        animationDuration: duration === undefined ? undefined : `${duration}ms`,
        animationDelay: delay ? `${delay}ms` : undefined,
      }}
    >
      {media?.kind === "pdf" && pdfSource && (
        <PdfSlide
          source={pdfSource}
          fallbackSource={pdfFallback}
          page={media.page}
          large={playMedia}
          onReady={ready}
        />
      )}
      {media && media.kind !== "pdf" && (
        <MediaLayer
          key={media.id}
          media={media}
          background={false}
          playing={playMedia}
          silent={mutedMedia}
          onReady={ready}
        />
      )}
      {(hasText || editable) && (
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
              {editable ? undefined : text}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
