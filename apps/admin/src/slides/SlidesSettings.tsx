import { t as tr } from "../i18n";
import type { KeepAwakeSetting } from "../useKeepAwake";
import { ClearCachedServicesButton } from "../offline/ClearCachedServicesButton";
import type { Appearance } from "./appearance";
export function SlidesSettings({
  keepAwake,
  themes,
  appearance,
  change,
  back,
  saved,
  clearCachedServices,
}: {
  keepAwake: KeepAwakeSetting;
  themes?: () => void;
  appearance: Appearance;
  change: (value: Appearance) => void;
  back: () => void;
  saved: boolean;
  clearCachedServices: () => Promise<void>;
}) {
  return (
    <section className="slides-settings" aria-labelledby="settings-title">
      <button className="secondary" onClick={back}>
        {tr("← Back to controller")}
      </button>
      <p className="settings-eyebrow">{tr("SLIDES / SETTINGS")}</p>
      <h1 id="settings-title">{tr("Settings")}</h1>
      <button onClick={themes} disabled={!themes}>
        {tr("Slide themes")}
      </button>
      <fieldset className="appearance-settings">
        <legend>{tr("Appearance")}</legend>
        <p>{tr("Choose the control surface that works best in your room.")}</p>
        <div className="appearance-options">
          {(["light", "dark"] as const).map((value) => (
            <label
              key={value}
              className={`appearance-option ${appearance === value ? "chosen" : ""}`}
            >
              <span
                className={`appearance-sample sample-${value}`}
                aria-hidden="true"
              >
                <span />
                <span />
                <span />
              </span>
              <span className="appearance-option-title">
                <input
                  type="radio"
                  name="appearance"
                  value={value}
                  checked={appearance === value}
                  onChange={() => change(value)}
                />
                {value === "light" ? tr("Light") : tr("Dark")}
              </span>
              <span>
                {value === "light"
                  ? tr("Neutral panels for bright rooms.")
                  : tr("Pure black for a dark production booth.")}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="appearance-settings">
        <legend>{tr("Screen")}</legend>
        <label className="keep-awake-toggle">
          <input
            type="checkbox"
            checked={keepAwake.enabled}
            onChange={(event) => keepAwake.change(event.target.checked)}
          />
          {tr("Keep screen awake")}
        </label>
        {keepAwake.message && <p role="status">{keepAwake.message}</p>}
      </fieldset>
      <fieldset className="appearance-settings">
        <legend>{tr("Offline services")}</legend>
        <ClearCachedServicesButton clear={clearCachedServices} />
      </fieldset>
      <p role="status">
        {saved
          ? tr(
              "Saved on this browser. Your choice is remembered on this device.",
            )
          : tr(
              "Applied for this session. This browser could not save your preference.",
            )}
      </p>
      <p>
        {tr(
          "Appearance changes only the slides controller. Your audience output and slide formatting stay the same.",
        )}
      </p>
    </section>
  );
}
