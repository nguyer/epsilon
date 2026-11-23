import { t as tr } from "../i18n";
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
        aria-label={tr("Transpose")}
        title={tr("Transpose")}
      >
        <AppIcon name="transpose" />
      </summary>
      <div className="charts-capo-popup">
        <h3>{tr("Transpose")}</h3>
        <label>
          {tr("Key")}
          <select
            aria-label={tr("Key")}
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
        <div className="charts-capo-label">{tr("Capo")}</div>
        <div className="charts-transpose-stepper">
          <button
            type="button"
            className="secondary"
            aria-label={tr("Reset capo")}
            title={tr("Reset capo")}
            disabled={disabled || value === 0}
            onClick={() => change(0)}
          >
            <AppIcon name="close" />
          </button>
          <output aria-label={tr("Capo")} aria-live="polite">
            {value}
          </output>
          <button
            type="button"
            className="secondary"
            aria-label={tr("Decrease capo")}
            title={tr("Decrease capo")}
            disabled={disabled || value <= 0}
            onClick={() => change(value - 1)}
          >
            <AppIcon name="minus" />
          </button>
          <button
            type="button"
            className="secondary"
            aria-label={tr("Increase capo")}
            title={tr("Increase capo")}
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
