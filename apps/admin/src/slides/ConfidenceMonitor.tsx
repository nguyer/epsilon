import { countdownText } from "@church/slides-model";
import { t as tr } from "../i18n";
import { useKeepAwake } from "../useKeepAwake";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type ConfidenceState } from "@church/slides-model";
import { confidenceLayout } from "./confidence-layout";
import { SlidesIcon } from "./SlidesIcon";
import { openSlidesChannel } from "./channel";
import { useLocalScreen } from "./local-outputs";
import type { ConfidenceOptions, SlideOutput } from "./output-settings";
import { useOutputFromLink } from "./useOutputSettings";
import { useOutputKeyboard } from "./output-keyboard";
import { useClockNow, formatClock, elapsedTime } from "./Clock";
import "./slides.css";
import "./confidence.css";
export const emptyConfidence: ConfidenceState = {
  lines: [],
  nextLine: "",
  itemStartedAt: null,
};
export function ConfidenceCanvas({
  output = emptyConfidence,
  options,
}: {
  output?: ConfidenceState;
  options?: ConfidenceOptions;
}) {
  const host = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null),
    now = useClockNow();
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0;
  }, [
    output.lines,
    output.reference,
    output.nextLine,
    output.nextChords,
    output.nextLines,
    options?.nextLineCount,
    options?.showNextLine,
  ]);
  const [size, setSize] = useState({ width: 1280, height: 720 });
  useLayoutEffect(() => {
    if (!host.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  const scale = Math.min(size.width / 1280, size.height / 720);
  const showClock = options?.showClock ?? true;
  const showTimer = options?.showTimer ?? true;
  const { rows, next, font } = confidenceLayout(
    output.countdownAt === undefined
      ? output
      : {
          ...output,
          lines: [
            output.countdownLabels?.above,
            countdownText(output.countdownAt, now),
            output.countdownLabels?.below,
          ]
            .flatMap((value) => (value?.trim() ? value.split("\n") : []))
            .map((text) => ({ text, chords: [] })),
        },
    size.width,
    size.height,
    options,
  );
  return (
    <div
      ref={host}
      className="confidence-canvas"
      role="img"
      aria-label={tr("Confidence monitor")}
    >
      <div
        ref={content}
        className={`confidence-content ${!showClock && !showTimer ? "confidence-content-full" : ""}`}
        style={{ fontSize: font }}
      >
        <div className="confidence-lines">
          <div className="confidence-current">
            {rows.map((line, index) => (
              <ConfidenceRow key={index} line={line} />
            ))}
            {output.reference && (
              <div className="confidence-scripture-reference" dir="auto">
                {output.reference}
              </div>
            )}
          </div>
          {next.length > 0 && (
            <div className="confidence-next">
              {next.map((line, index) => (
                <ConfidenceRow key={index} line={line} />
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="confidence-times" style={{ fontSize: 48 * scale }}>
        {showClock && (
          <time
            aria-label={tr("Current time")}
            dateTime={new Date(now).toISOString()}
          >
            {formatClock(now)}
          </time>
        )}
        {showTimer && (
          <span
            className="confidence-elapsed"
            aria-label={tr("Time on current service item")}
          >
            {elapsedTime(output.itemStartedAt, now)}
          </span>
        )}
      </div>
    </div>
  );
}
export function ConfidenceScreen({ serviceId }: { serviceId: string }) {
  useKeepAwake("slides");
  const [outputs, setOutputs] = useState<SlideOutput[]>();
  const options = useOutputFromLink("confidence", outputs);
  const [output, setOutput] = useState(emptyConfidence),
    [connected, setConnected] = useState(false),
    [screenError, setScreenError] = useState("");
  const host = useRef<HTMLDivElement>(null);
  useOutputKeyboard(serviceId, host);
  useEffect(() => {
    const channel = openSlidesChannel({
      subscription: { role: "confidence", serviceId },
      event: (event) => {
        if (event.type === "confidence") {
          setOutput(event.output);
          if (event.outputs) setOutputs(event.outputs);
        }
      },
      status: setConnected,
      error: () => {},
    });
    return () => channel.close();
  }, [serviceId]);
  const { frame: local } = useLocalScreen(serviceId, "confidence");
  return (
    <div className="confidence-screen" ref={host} tabIndex={-1}>
      <ConfidenceCanvas
        output={local && (local.active || !connected) ? local.output : output}
        options={options}
      />
      <div className="screen-actions">
        <button
          className="audience-fullscreen"
          aria-label={tr("Full screen")}
          title={tr("Full screen")}
          onClick={async () => {
            try {
              if (!host.current?.requestFullscreen) throw new Error();
              await host.current.requestFullscreen();
              setScreenError("");
            } catch {
              setScreenError(
                tr("Full screen isn't available in this browser."),
              );
            }
          }}
        >
          <SlidesIcon name="fullscreen" />
        </button>
        {screenError && <span role="status">{screenError}</span>}
        {!connected && !local?.active && (
          <span>{tr("Connection lost · holding last slide")}</span>
        )}
      </div>
    </div>
  );
}

function ConfidenceRow({ line }: { line: { text: string; chords: string } }) {
  return (
    <div className="confidence-line">
      {line.chords && <pre className="confidence-chords">{line.chords}</pre>}
      {(line.text || !line.chords) && (
        <pre className="confidence-lyrics">{line.text || " "}</pre>
      )}
    </div>
  );
}
