import type { Appearance } from "./appearance";
export function SlidesSettings({
  themes,
  appearance,
  change,
  back,
  saved,
}: {
  themes: () => void;
  appearance: Appearance;
  change: (value: Appearance) => void;
  back: () => void;
  saved: boolean;
}) {
  return (
    <section className="slides-settings" aria-labelledby="settings-title">
      <button className="secondary" onClick={back}>
        ← Back to controller
      </button>
      <p className="settings-eyebrow">SLIDES / SETTINGS</p>
      <h1 id="settings-title">Settings</h1>
      <button onClick={themes}>Slide themes</button>
      <fieldset className="appearance-settings">
        <legend>Appearance</legend>
        <p>Choose the control surface that works best in your room.</p>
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
                {value === "light" ? "Light" : "Dark"}
              </span>
              <span>
                {value === "light"
                  ? "Neutral panels for bright rooms."
                  : "Pure black for a dark production booth."}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <p role="status">
        {saved
          ? "Saved on this browser. Your choice is remembered on this device."
          : "Applied for this session. This browser could not save your preference."}
      </p>
      <p>
        Appearance changes only the slides controller. Your audience output and
        slide formatting stay the same.
      </p>
    </section>
  );
}
