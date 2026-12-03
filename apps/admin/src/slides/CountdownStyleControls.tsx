import {
  slideFontSizeRange,
  countdownTextStyle,
  defaultSlideFontWeight,
  fontWeights,
  resolvedFontWeight,
  supportedLocalWeights,
  type CountdownPresentation,
  type SlideStyle,
} from "@church/slides-model";
import { t as tr } from "../i18n";
import { SlideFontPicker } from "./SlideFontPicker";
import { NumericSlider } from "./NumericSlider";
import { SlidesIcon } from "./SlidesIcon";

export function CountdownStyleControls({
  countdown,
  style,
  change,
}: {
  countdown: CountdownPresentation;
  style: SlideStyle;
  change: (overrides: CountdownPresentation["style"]) => void;
}) {
  const timer = countdownTextStyle(style, countdown);
  const weights = supportedLocalWeights(timer.font);
  const weight = resolvedFontWeight(timer);
  return (
    <details className="editor-format format-section" open>
      <summary>{tr("Countdown timer style")}</summary>
      <div className="format-section-body">
        <SlideFontPicker
          value={timer.font}
          choose={(font) => {
            const fontWeight = defaultSlideFontWeight(font);
            change({
              ...countdown.style,
              font,
              fontWeight,
              bold: fontWeight >= 700,
            });
          }}
        />
        <label>
          {tr("Font weight")}
          <select
            value={weight}
            onChange={(event) => {
              const fontWeight = Number(event.target.value);
              change({
                ...countdown.style,
                fontWeight,
                bold: fontWeight >= 700,
              });
            }}
          >
            {fontWeights
              .filter(
                ({ value }) =>
                  !weights || weights.includes(value) || value === weight,
              )
              .map(({ label, value }) => (
                <option key={value} value={value}>
                  {tr(label === "Light" ? "fontWeight.light" : label)}
                </option>
              ))}
          </select>
        </label>
        <div
          className="text-style-toggles"
          role="group"
          aria-label={tr("Countdown timer style")}
        >
          <button
            type="button"
            aria-label={tr("Bold")}
            title={tr("Bold")}
            aria-pressed={weight >= 700}
            onClick={() =>
              change({
                ...countdown.style,
                bold: weight < 700,
                fontWeight:
                  weight < 700 ? 700 : defaultSlideFontWeight(timer.font),
              })
            }
          >
            <SlidesIcon name="bold" />
          </button>
          <button
            type="button"
            aria-label={tr("Italic")}
            title={tr("Italic")}
            aria-pressed={timer.italic}
            onClick={() =>
              change({ ...countdown.style, italic: !timer.italic })
            }
          >
            <SlidesIcon name="italic" />
          </button>
        </div>
        <NumericSlider
          label={tr("Text size")}
          min={slideFontSizeRange.min}
          max={slideFontSizeRange.max}
          value={timer.fontSize}
          change={(fontSize) => change({ ...countdown.style, fontSize })}
        />
        <label>
          {tr("Text color")}
          <input
            type="color"
            value={timer.foreground}
            onChange={(event) =>
              change({ ...countdown.style, foreground: event.target.value })
            }
          />
        </label>
        {countdown.style && (
          <button
            type="button"
            className="secondary"
            onClick={() => change(undefined)}
          >
            {tr("Reset timer style")}
          </button>
        )}
      </div>
    </details>
  );
}
