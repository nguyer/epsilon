import { useEffect, useRef } from "react";
import { capoForKey, displayedKey, transposeKeys } from "./capo";
import { AppIcon } from "../AppIcon";
export function CapoMenu({
  musicalKey,
  value,
  disabled,
  change,
}: {
  musicalKey?: string;
  value: number;
  disabled: boolean;
  change: (value: number) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (menu.current && !menu.current.contains(e.target as Node))
        menu.current.open = false;
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menu.current?.open) {
        menu.current.open = false;
        menu.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, []);
  return (
    <details className="charts-capo" ref={menu}>
      <summary
        data-active={value !== 0}
        aria-label="Transpose"
        title="Transpose"
      >
        <AppIcon name="transpose" />
      </summary>
      <div className="charts-capo-popup">
        <h3>Transpose</h3>
        <label>
          Key
          <select
            aria-label="Key"
            value={musicalKey ? displayedKey(musicalKey, value) : ""}
            disabled={disabled || !musicalKey}
            onChange={(event) => {
              if (musicalKey)
                change(capoForKey(musicalKey, event.target.value, value));
            }}
          >
            {!musicalKey && <option value="">—</option>}
            {transposeKeys.map((key) => (
              <option key={key.value} value={key.value}>
                {key.label}
              </option>
            ))}
          </select>
        </label>
        <div className="charts-capo-label">Capo</div>
        <div className="charts-transpose-stepper">
          <button
            type="button"
            className="secondary"
            aria-label="Reset capo"
            title="Reset capo"
            disabled={disabled || value === 0}
            onClick={() => change(0)}
          >
            <AppIcon name="close" />
          </button>
          <output aria-label="Capo" aria-live="polite">
            {value}
          </output>
          <button
            type="button"
            className="secondary"
            aria-label="Decrease capo"
            title="Decrease capo"
            disabled={disabled || value <= 0}
            onClick={() => change(value - 1)}
          >
            <AppIcon name="minus" />
          </button>
          <button
            type="button"
            className="secondary"
            aria-label="Increase capo"
            title="Increase capo"
            disabled={disabled || value >= 12}
            onClick={() => change(value + 1)}
          >
            <AppIcon name="add" />
          </button>
        </div>
      </div>
    </details>
  );
}
