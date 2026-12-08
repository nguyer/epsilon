import { useEffect, useEffectEvent, useRef } from "react";
import { t as tr } from "./i18n";
import "./accent-color-picker.css";

export function AccentColorPicker({
  color,
  defaultColor,
  disabled,
  change,
}: {
  color: string | null;
  defaultColor: string;
  disabled: boolean;
  change: (color: string | null) => Promise<boolean>;
}) {
  const field = useRef<HTMLInputElement>(null);
  const value = color ?? defaultColor;
  const saveColor = useEffectEvent(change);
  useEffect(() => {
    const input = field.current;
    if (!input) return;
    input.value = value;
    function commit() {
      if (!input || input.value === value) return;
      void saveColor(input.value).then((saved) => {
        if (!saved) input.value = value;
      });
    }
    // The browser fires change when the user commits the color picker.
    input.addEventListener("change", commit);
    return () => input.removeEventListener("change", commit);
  }, [value]);

  return (
    <div className="accent-color-setting">
      <label>
        {tr("Accent color")}
        <input
          ref={field}
          type="color"
          defaultValue={value}
          disabled={disabled}
        />
      </label>
      {color && (
        <button
          type="button"
          className="secondary"
          disabled={disabled}
          onClick={() => void change(null)}
        >
          {tr("Reset")}
        </button>
      )}
    </div>
  );
}
