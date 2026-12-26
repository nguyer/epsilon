import { t as tr } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { decibelsToGain } from "@church/music-model";
import {
  faderToGain,
  gainToFader,
  gainToDb,
  gainLabel,
  minFaderDb,
  maxFaderDb,
} from "./audio/mixer";
export function VolumeFader({
  name,
  gain,
  onChange,
  getLevel,
  getMuted,
  active = true,
}: {
  name: string;
  gain: number;
  onChange: (gain: number) => void;
  getLevel?: () => number;
  getMuted?: () => boolean;
  active?: boolean;
}) {
  const [editing, setEditing] = useState(false),
    [draft, setDraft] = useState("");
  const cancelled = useRef(false);
  const meter = useRef<HTMLDivElement>(null);
  const readMeter = useRef({ getLevel, getMuted });
  readMeter.current = { getLevel, getMuted };
  const gesture = useRef({ x: 0, y: 0, moved: false, lastTap: 0 });
  useEffect(() => {
    if (!active) return;
    let frame = 0,
      lastFrame = 0,
      displayed = 0,
      clippedUntil = 0;
    const draw = (now: number) => {
      if (now - lastFrame >= 33) {
        const peak = readMeter.current.getLevel?.() ?? 0;
        displayed = Math.max(
          peak,
          displayed * Math.pow(0.08, (now - lastFrame) / 1000),
        );
        if (peak >= 1) clippedUntil = now + 750;
        if (meter.current) {
          const height =
            displayed > 0
              ? Math.max(0, Math.min(1, (gainToDb(displayed) + 60) / 60))
              : 0;
          const node = meter.current;
          const level = String(height);
          const clip = String(now < clippedUntil);
          const muted = String(readMeter.current.getMuted?.() ?? false);
          if (node.style.getPropertyValue("--meter-level") !== level)
            node.style.setProperty("--meter-level", level);
          if (node.dataset.clip !== clip) node.dataset.clip = clip;
          if (node.dataset.muted !== muted) node.dataset.muted = muted;
        }
        lastFrame = now;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [active]);
  function commit() {
    if (
      !cancelled.current &&
      draft.trim() !== "" &&
      Number.isFinite(Number(draft))
    )
      onChange(
        decibelsToGain(
          Math.max(minFaderDb, Math.min(maxFaderDb, Number(draft))),
        ),
      );
    setEditing(false);
  }
  return (
    <div className="mixer-volume">
      {editing ? (
        <label className="mixer-db-entry">
          <input
            autoFocus
            type="number"
            min={minFaderDb}
            max={maxFaderDb}
            step={0.1}
            aria-label={tr("{v0} level in dB", { v0: name })}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") {
                e.preventDefault();
                cancelled.current = e.key === "Escape";
                e.currentTarget.blur();
              }
            }}
          />
          <span>dB</span>
        </label>
      ) : (
        <button
          type="button"
          className="mixer-db-value"
          aria-label={tr("{v0} level: {v1}. Edit decibels", {
            v0: name,
            v1: gainLabel(gain),
          })}
          onClick={() => {
            cancelled.current = false;
            setDraft(gain > 0 ? gainToDb(gain).toFixed(1) : String(minFaderDb));
            setEditing(true);
          }}
        >
          {gainLabel(gain)}
        </button>
      )}
      <div className="mixer-fader-bank">
        <div
          className="mixer-level-meter"
          ref={meter}
          role="img"
          aria-label={tr("{v0} live output level", { v0: name })}
        >
          <div className="mixer-level-fill" />
        </div>
        <label className="mixer-fader">
          <input
            aria-label={tr("{v0} volume", { v0: name })}
            aria-orientation="vertical"
            aria-valuetext={gainLabel(gain)}
            type="range"
            min={0}
            max={100}
            step={0.1}
            value={gainToFader(gain) * 100}
            onDoubleClick={() => onChange(1)}
            onPointerDown={(e) => {
              gesture.current.x = e.clientX;
              gesture.current.y = e.clientY;
              gesture.current.moved = false;
            }}
            onPointerMove={(e) => {
              if (
                Math.hypot(
                  e.clientX - gesture.current.x,
                  e.clientY - gesture.current.y,
                ) > 12
              )
                gesture.current.moved = true;
            }}
            onPointerCancel={() => {
              gesture.current.lastTap = 0;
            }}
            onPointerUp={(e) => {
              const now = performance.now();
              if (!gesture.current.moved && e.pointerType !== "mouse") {
                if (
                  gesture.current.lastTap &&
                  now - gesture.current.lastTap < 350
                ) {
                  onChange(1);
                  gesture.current.lastTap = 0;
                } else gesture.current.lastTap = now;
              } else gesture.current.lastTap = 0;
            }}
            onChange={(e) =>
              onChange(faderToGain(Number(e.target.value) / 100))
            }
          />
        </label>
        <div className="mixer-db-scale" aria-hidden="true">
          {[6, 0, -6, -12, -24, -36, -60].map((db) => (
            <span
              key={db}
              data-db={db}
              style={{ bottom: `${gainToFader(decibelsToGain(db)) * 100}%` }}
            >
              {db > 0 ? `+${db}` : db}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
