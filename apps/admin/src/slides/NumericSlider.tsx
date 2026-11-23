import { t as tr } from "../i18n";
import { useEffect, useId, useState } from "react";
import { numericDraft, commitNumericDraft } from "./numeric-value";
export function NumericSlider({
  reset,
  label,
  value,
  min,
  max,
  step = 1,
  precision = 0,
  unit = "",
  change,
}: {
  reset?: () => void;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  precision?: number;
  unit?: string;
  change: (value: number) => void;
}) {
  const id = useId(),
    [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  function commit() {
    const next = commitNumericDraft(draft, value, min, max, precision);
    setDraft(String(next));
    if (next !== value) change(next);
  }
  return (
    <div className="numeric-slider">
      <div className="numeric-label">
        <label htmlFor={id}>{label}</label>
        {reset && (
          <span className="theme-field-status">
            {tr("Override")}{" "}
            <button
              type="button"
              onClick={reset}
              aria-label={tr("Reset {v0} to theme", { v0: label })}
            >
              {tr("Reset")}
            </button>
          </span>
        )}
      </div>
      <div className="numeric-slider-inputs">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => change(Number(e.target.value))}
        />
        <input
          aria-label={tr("{v0} value", { v0: label })}
          type="number"
          min={min}
          max={max}
          step={precision === 0 ? 1 : "any"}
          inputMode={precision === 0 ? "numeric" : "decimal"}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            const next = numericDraft(e.target.value, min, max, precision);
            if (next !== null && next !== value) change(next);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setDraft(String(value));
              e.stopPropagation();
            }
          }}
        />
        {unit && <span>{unit}</span>}
      </div>
    </div>
  );
}
