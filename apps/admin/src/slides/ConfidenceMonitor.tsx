import { t as tr } from "../i18n";
import { useKeepAwake } from "../useKeepAwake";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type ConfidenceState } from "@church/slides-model";
import { confidenceLayout } from "./confidence-layout";
import { SlidesIcon } from "./SlidesIcon";
import { openSlidesChannel } from "./channel";
import { useLocalScreen } from "./local-outputs";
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
}: {
  output?: ConfidenceState;
}) {
  const host = useRef<HTMLDivElement>(null),
    now = useClockNow();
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
  const { rows, next, font } = confidenceLayout(
    output,
    size.width,
    size.height,
  );
  return (
    <div
      ref={host}
      className="confidence-canvas"
      role="img"
      aria-label={tr("Confidence monitor")}
    >
      <div className="confidence-content" style={{ fontSize: font }}>
        <div className="confidence-current">
          {rows.map((line, index) => (
            <ConfidenceRow key={index} line={line} />
          ))}
        </div>
        {next.length > 0 && (
          <div className="confidence-next">
            {next.map((line, index) => (
              <ConfidenceRow key={index} line={line} />
            ))}
          </div>
        )}
      </div>
      <div className="confidence-times" style={{ fontSize: 48 * scale }}>
        <time
          aria-label={tr("Current time")}
          dateTime={new Date(now).toISOString()}
        >
          {formatClock(now)}
        </time>
        <span
          className="confidence-elapsed"
          aria-label={tr("Time on current service item")}
        >
          {elapsedTime(output.itemStartedAt, now)}
        </span>
      </div>
    </div>
  );
}
export function ConfidenceScreen({ serviceId }: { serviceId: string }) {
  useKeepAwake("slides");
  useOutputKeyboard(serviceId);
  const [output, setOutput] = useState(emptyConfidence),
    [connected, setConnected] = useState(false),
    [screenError, setScreenError] = useState("");
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const channel = openSlidesChannel({
      subscription: { role: "confidence", serviceId },
      event: (event) => {
        if (event.type === "confidence") setOutput(event.output);
      },
      status: setConnected,
      error: () => {},
    });
    return () => channel.close();
  }, [serviceId]);
  const { frame: local } = useLocalScreen(serviceId, "confidence");
  return (
    <div className="confidence-screen" ref={host}>
      <ConfidenceCanvas
        output={local && (local.active || !connected) ? local.output : output}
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
      {line.chords && (
        <div className="confidence-chords" aria-label={line.chords.trim()}>
          {Array.from(line.chords.matchAll(/\S+/gu), (match) => (
            <span
              key={match.index}
              style={{
                left: `${Array.from(line.chords.slice(0, match.index)).length * 0.602}em`,
              }}
            >
              <span>{match[0]}</span>
            </span>
          ))}
        </div>
      )}
      {(line.text || !line.chords) && (
        <pre className="confidence-lyrics">{line.text || " "}</pre>
      )}
    </div>
  );
}
