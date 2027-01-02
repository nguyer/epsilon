import { videoStarts } from "./video-start";
import { useClockNow } from "./Clock";
import { elapsedTransition } from "./presentation-clock";
import { t as tr } from "../i18n";
import "./cmg-fonts.css";
import {
  useContext,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
} from "react";
import { PresentationAssets } from "./preparation";
import {
  installSlideFont,
  readSlideFont,
  slideFont,
} from "./presentation-font";
import {
  countdownText,
  countdownTextStyle,
  slideTextBox,
  fullSlideBox,
  slideWidth,
  type SlideBox,
  type CountdownPresentation,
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
import { SlideWatermark } from "./SlideWatermark";
import { PdfSlide } from "./PdfSlide";
import { mediaUrl } from "@church/slides-model";
import { textAppearance } from "./text-style";
import { SlideBoxEditor } from "./SlideBoxEditor";
import { boxPosition, fitSlideMedia, adjustSlideBox } from "./slide-box";
import "./media.css";
type SlideCanvasProps = {
  timing?: OutputState["timing"];
  media?: SlideMedia;
  playMedia?: boolean;
  mutedMedia?: boolean;
  videoStartedAt?: number;
  automation?: OutputState["automation"];
  text: string;
  reference?: string;
  bounds?: SlideBox;
  onBoundsChange?: (bounds: SlideBox) => void;
  style: SlideStyle;
  blank?: boolean;
  keyColor?: string;
  blackoutTransition?: OutputState["blackoutTransition"];
  label: string;
  editable?: boolean;
  onChange?: (text: string, enter?: boolean) => void;
  onCountdownTextChange?: (position: "above" | "below", text: string) => void;
  cueKey?: string;
  countdownAt?: number | null;
  countdown?: CountdownPresentation;
  watermark?: OutputState["watermark"];
  watermarkTransition?: OutputState["watermarkTransition"];
  onVideoEnded?: () => void;
};
type ContentFrame = Pick<
  SlideCanvasProps,
  "media" | "text" | "reference" | "bounds" | "style" | "countdown"
> & {
  key: string;
  countdownAt?: number | null;
  blank: boolean;
};

export function SlideCanvas(props: SlideCanvasProps) {
  const {
    text,
    style,
    media,
    blank = false,
    blackoutTransition,
    keyColor,
    label,
    editable = false,
    playMedia = false,
    cueKey,
  } = props;
  const editing =
    editable || !!props.onCountdownTextChange || !!props.onBoundsChange;
  const now = useClockNow(props.countdownAt, props.countdownAt != null);
  const key = blank ? "blackout" : (cueKey ?? "current");
  const transitions = blackoutTransition ?? style;
  const frame = {
    key,
    style,
    countdown: props.countdown,
    countdownAt: props.countdownAt,
    reference: props.reference,
    bounds: props.bounds,
    text:
      props.countdownAt !== undefined
        ? countdownText(props.countdownAt, now)
        : text,
    media,
    blank,
  };
  const [previous, setPrevious] = useState<ContentFrame>(frame);
  const [fade, setFade] = useState<{
    from: ContentFrame;
    to: string;
    duration: number;
    sequential: boolean;
    ready: boolean;
    elapsed: number;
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
      !editing &&
      from.key !== key &&
      duration > 0 &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPrevious(frame);
    setFade(
      animate
        ? {
            from:
              from.countdownAt != null
                ? {
                    ...from,
                    text: countdownText(
                      from.countdownAt,
                      props.timing?.at ?? Date.now(),
                    ),
                  }
                : from,
            to: key,
            duration,
            sequential:
              contentTransition === "fade-through" && !from.blank && !blank,
            ready: blank || !media,
            elapsed: elapsedTransition(
              props.timing?.sharedVideo
                ? (videoStarts.startTime(props.timing.id) ?? props.timing.at)
                : props.timing?.at,
            ),
          }
        : null,
    );
  } else if (
    previous.style !== style ||
    previous.text !== frame.text ||
    previous.reference !== frame.reference ||
    previous.bounds !== frame.bounds ||
    previous.countdown !== frame.countdown ||
    previous.countdownAt !== frame.countdownAt ||
    previous.media !== media
  ) {
    setPrevious(frame);
  }
  useEffect(() => {
    if (!fade?.ready) return;
    const timer = setTimeout(
      () => {
        setFade((current) => (current === fade ? null : current));
      },
      Math.max(0, fade.duration - fade.elapsed) + 50,
    );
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
      className={`slide-canvas ${editing ? "slide-canvas-editable" : ""}`}
      role={editing ? "group" : "img"}
      aria-label={label}
      style={{
        background:
          keyColor ??
          (blank ||
          backgroundTransition === "fade-through" ||
          media?.kind === "video" ||
          style.backgroundMedia?.kind === "video"
            ? "#000000"
            : style.background),
        color: style.foreground,
        textAlign: style.align,
      }}
    >
      <SlideBackground
        timing={props.timing}
        media={
          blank || media?.kind === "video" ? undefined : style.backgroundMedia
        }
        color={
          keyColor ??
          (blank || media?.kind === "video" ? "#000000" : style.background)
        }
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
              reference={layer.reference}
              bounds={layer.bounds}
              onBoundsChange={outgoing ? undefined : props.onBoundsChange}
              countdown={layer.countdown}
              style={layer.style}
              editable={!outgoing && editable}
              onCountdownTextChange={
                outgoing ? undefined : props.onCountdownTextChange
              }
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
              delay={
                activeFade?.ready
                  ? (outgoing ? 0 : delay) - activeFade.elapsed
                  : undefined
              }
              timing={outgoing ? undefined : props.timing}
              videoStartedAt={
                outgoing
                  ? undefined
                  : (props.timing?.at ??
                    props.videoStartedAt ??
                    props.automation?.videoStartedAt)
              }
              ready={
                outgoing
                  ? undefined
                  : () => {
                      setFade((current) =>
                        current?.to === key && !current.ready
                          ? {
                              ...current,
                              ready: true,
                              elapsed: elapsedTransition(
                                props.timing?.sharedVideo
                                  ? (videoStarts.startTime(props.timing.id) ??
                                      props.timing.at)
                                  : props.timing?.at,
                              ),
                            }
                          : current,
                      );
                    }
              }
            />
          );
        })}
      <SlideWatermark
        startedAt={props.timing?.at}
        watermark={blank ? undefined : props.watermark}
        transition={
          props.watermarkTransition
            ? (blackoutTransition ?? props.watermarkTransition)
            : undefined
        }
      />
    </div>
  );
}

function SlideContent({
  bounds,
  onBoundsChange,
  text,
  reference,
  countdown,
  style,
  editable = false,
  onChange,
  onCountdownTextChange,
  media,
  playMedia = false,
  mutedMedia = false,
  videoStartedAt,
  timing,
  onVideoEnded,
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
  const [mediaRatio, setMediaRatio] = useState<{ id: string; ratio: number }>();
  const [draft, setDraft] = useState<ReturnType<typeof adjustSlideBox> | null>(
    null,
  );
  const mediaKey = media
    ? media.kind === "pdf"
      ? `${media.id}:${media.page}`
      : media.id
    : undefined;
  const ratio = mediaRatio?.id === mediaKey ? mediaRatio?.ratio : undefined;
  const baseBounds = media
    ? fitSlideMedia(ratio, bounds ?? fullSlideBox)
    : (bounds ?? slideTextBox(style));
  const contentBounds = draft?.bounds ?? baseBounds;
  const reportAspect =
    onBoundsChange && mediaKey
      ? (value: number) =>
          setMediaRatio((prior) =>
            prior?.id === mediaKey && prior.ratio === value
              ? prior
              : { id: mediaKey, ratio: value },
          )
      : undefined;

  const font = slideFont(style);
  const timerStyle = countdown ? countdownTextStyle(style, countdown) : style;
  const timerFont = countdown && slideFont(timerStyle);
  const pdfUrl = media?.kind === "pdf" ? mediaUrl(media) : undefined;
  const pdf = usePresentationAsset(pdfUrl ?? "", !!cueKey);
  const fontAsset = usePresentationAsset(font ?? "", !!cueKey);
  const timerFontAsset = usePresentationAsset(timerFont ?? "", !!cueKey);
  const prepared = useContext(PresentationAssets);
  const pdfSource =
    pdfUrl &&
    (pdf?.pdfData ?? pdf?.source ?? (prepared === null ? pdfUrl : undefined));
  const pdfFallback = pdf?.pdfData && !prepared?.cacheOnly ? pdfUrl : undefined;
  const [standaloneFont, setStandaloneFont] = useState<string>();
  const standalone = prepared === null;
  useEffect(() => {
    if (!font || !standalone) return;
    let active = true;
    let release: (() => void) | undefined;
    void readSlideFont(font).then(async (blob) => {
      if (!blob || !active) return;
      release = await installSlideFont(font, blob).catch(() => undefined);
      if (!active) release?.();
      else if (release) setStandaloneFont(font);
    });
    return () => {
      active = false;
      release?.();
      setStandaloneFont(undefined);
    };
  }, [font, standalone]);
  const reportReady = useRef(ready);
  reportReady.current = ready;
  useEffect(() => {
    if (pdfUrl && !pdfSource && pdf) reportReady.current?.();
  }, [pdfUrl, pdfSource, pdf?.source]);
  const box = useRef<HTMLDivElement>(null),
    textLayout = useRef<HTMLDivElement>(null),
    textViewport = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || !textLayout.current || !textViewport.current) return;
    const fit = () => {
      if (!box.current || !textLayout.current || !textViewport.current) return;
      const scale = box.current.clientWidth / slideWidth;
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
    observer.observe(textViewport.current);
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
    reference,
    style.fontSize,
    style.font,
    fontAsset,
    timerFontAsset,
    countdown,
    standaloneFont,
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
    !!onCountdownTextChange,
  ]);
  const hasText = text.trim().length > 0 || !!reference;
  function caption(position: "above" | "below") {
    const label = tr(
      position === "above" ? "Text above timer" : "Text below timer",
    );
    const value = countdown?.[position] ?? "";
    if (!onCountdownTextChange && !value.trim()) return null;
    return (
      <div className="countdown-part">
        <SlideText
          text={value}
          style={style}
          label={label}
          placeholder={label}
          onChange={
            onCountdownTextChange
              ? (text) => onCountdownTextChange(position, text)
              : undefined
          }
        />
      </div>
    );
  }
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
      {media && (
        <div className="slide-media-box" style={boxPosition(contentBounds)}>
          {media?.kind === "pdf" && pdfSource && (
            <PdfSlide
              source={pdfSource}
              fallbackSource={pdfFallback}
              page={media.page}
              large={playMedia}
              onReady={ready}
              onAspectRatio={reportAspect}
            />
          )}
          {media && media.kind !== "pdf" && (
            <MediaLayer
              key={media.id}
              media={media}
              background={false}
              playing={playMedia}
              silent={mutedMedia}
              videoCue={timing?.id}
              sharedVideo={timing?.sharedVideo}
              startedAt={videoStartedAt}
              onReady={ready}
              onAspectRatio={reportAspect}
              onEnded={outgoing ? undefined : onVideoEnded}
            />
          )}
        </div>
      )}
      {(hasText || editable) && (
        <div
          className={
            onBoundsChange ? "slide-text slide-box-editable-text" : "slide-text"
          }
          ref={textViewport}
          style={{
            ...boxPosition(media ? slideTextBox(style) : contentBounds),
            justifyContent:
              style.verticalAlign === "top"
                ? "flex-start"
                : style.verticalAlign === "bottom"
                  ? "flex-end"
                  : "center",
          }}
        >
          <div
            ref={textLayout}
            className="slide-text-layout"
            style={{
              lineHeight: style.lineHeight ?? 1.25,
              whiteSpace:
                reference || style.shrinkWithoutWrapping ? "pre" : undefined,
              overflowWrap:
                reference || style.shrinkWithoutWrapping ? "normal" : undefined,
            }}
          >
            {countdown ? (
              <>
                {caption("above")}
                <div className="countdown-part">
                  <span
                    className="countdown-digits"
                    style={{
                      ...textAppearance(timerStyle),
                      color: timerStyle.foreground,
                      fontSize: `${timerStyle.fontSize / style.fontSize}em`,
                    }}
                  >
                    {text}
                  </span>
                </div>
                {caption("below")}
              </>
            ) : (
              <SlideText
                text={text}
                style={style}
                label={tr("Slide text")}
                onChange={editable ? onChange : undefined}
              />
            )}
            {reference && (
              <div className="scripture-reference" dir="auto">
                <span
                  style={{ ...textAppearance(style), textTransform: "none" }}
                >
                  {reference}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
      {onBoundsChange && (!media || ratio) && (
        <SlideBoxEditor
          bounds={baseBounds}
          ratio={ratio}
          draft={draft}
          preview={setDraft}
          commit={onBoundsChange}
        />
      )}
    </div>
  );
}

function SlideText({
  text,
  style,
  label,
  placeholder,
  onChange,
}: {
  text: string;
  style: SlideStyle;
  label: string;
  placeholder?: string;
  onChange?: (text: string, enter?: boolean) => void;
}) {
  const content = useRef<HTMLSpanElement>(null);
  const editing = !!onChange;

  function readText(node: HTMLSpanElement) {
    const transform = node.style.textTransform;
    node.style.textTransform = "none";
    const raw = node.innerText.replace(/\r\n/g, "\n");
    node.style.textTransform = transform;
    return raw;
  }

  useLayoutEffect(() => {
    const node = content.current;
    if (editing && node && readText(node) !== text) node.textContent = text;
  }, [text, editing]);

  function changed(enter = false) {
    const node = content.current;
    if (!node) return;
    const raw = readText(node);
    const value = raw.slice(0, 2000);
    if (raw !== value) node.textContent = value;
    onChange?.(value, enter);
  }

  return (
    <span
      ref={content}
      style={textAppearance(
        text.trim() ? style : { ...style, textBackgroundOpacity: 0 },
      )}
      className={editing && placeholder ? "countdown-text-editor" : undefined}
      data-placeholder={editing && !text ? placeholder : undefined}
      contentEditable={editing ? "plaintext-only" : undefined}
      suppressContentEditableWarning
      role={editing ? "textbox" : undefined}
      aria-label={editing ? label : undefined}
      aria-multiline={editing || undefined}
      tabIndex={editing ? 0 : undefined}
      onInput={
        editing
          ? (event) => {
              const input = event.nativeEvent as InputEvent;
              changed(
                !input.isComposing &&
                  (input.inputType === "insertParagraph" ||
                    input.inputType === "insertLineBreak"),
              );
            }
          : undefined
      }
      onPaste={
        editing
          ? (event) => {
              event.preventDefault();
              const selection = window.getSelection();
              if (!selection?.rangeCount) return;
              const range = selection.getRangeAt(0);
              if (!content.current?.contains(range.commonAncestorContainer))
                return;
              range.deleteContents();
              const node = document.createTextNode(
                event.clipboardData.getData("text/plain"),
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
      {editing ? undefined : text}
    </span>
  );
}
