import { accentForeground } from "@church/music-model";

// Consent must render without loading the SPA or allowing scripts in the OAuth page.
export function consentStyle(preferences?: {
  theme: string;
  accentColor: string | null;
}) {
  const accent = preferences?.accentColor;
  const dark = `body {
    color-scheme: dark;
    --surface: #000; --ink: #f3f3ef; --control: #222; --line: #484848;
    --cue: #00c8c8; --on-cue: #171717;
    --primary: transparent; --primary-ink: var(--ink);
    --hover: color-mix(in srgb, var(--cue) 12%, var(--control));
    --secondary: var(--control); --secondary-border: var(--line); --secondary-ink: var(--ink);
  }`;
  return `
  @font-face {
    font-family: "Epsilon UI"; font-weight: 100 900; font-display: swap;
    src: url("/assets/fonts/inter/InterVariable.woff2") format("woff2");
  }
  * { box-sizing: border-box; }
  body {
    color-scheme: light;
    --surface: #f2f2ef; --ink: #171717; --control: #fafaf8; --line: #b9b9b4;
    --cue: #006464; --on-cue: #fff;
    --primary: var(--cue); --primary-ink: var(--on-cue);
    --hover: color-mix(in srgb, var(--cue) 82%, var(--on-cue));
    --secondary: color-mix(in srgb, var(--cue) 9%, var(--control));
    --secondary-border: color-mix(in srgb, var(--cue) 33%, var(--control));
    --secondary-ink: var(--cue);
    background: var(--surface); color: var(--ink);
    font: 1rem/1.55 "Epsilon UI", system-ui, sans-serif; max-width: 30rem;
    margin: 8vh auto; padding: 1.25rem; overflow-wrap: anywhere;
  }
  ${preferences?.theme === "light" ? "" : preferences?.theme === "dark" ? dark : `@media (prefers-color-scheme: dark) { ${dark} }`}
  ${accent && /^#[0-9a-f]{6}$/i.test(accent) ? `body { --cue: ${accent}; --on-cue: ${accentForeground(accent)}; }` : ""}
  .actions, label { display: flex; align-items: center; gap: 10px; }
  .actions { flex-wrap: wrap; }
  button, a {
    display: inline-flex; align-items: center; justify-content: center;
    font: 13px "Epsilon UI", system-ui, sans-serif; min-height: 36px; padding: 5px 12px;
    border: 1px solid var(--cue); border-radius: 6px; cursor: pointer;
    text-decoration: none; background: var(--primary); color: var(--primary-ink);
  }
  .secondary {
    background: var(--secondary); border-color: var(--secondary-border); color: var(--secondary-ink);
  }
  @media (hover: hover) {
    button:hover, a:hover { background: var(--hover); }
    .secondary:hover {
      background: color-mix(in srgb, var(--secondary) 88%, var(--secondary-ink));
      border-color: color-mix(in srgb, var(--secondary-border) 65%, var(--secondary-ink));
    }
  }
  :focus-visible { outline: 2px solid var(--cue); outline-offset: 3px; }
  .permissions { display: grid; gap: 12px; }
  label { font: 600 12px "Epsilon UI", system-ui, sans-serif; cursor: pointer; }
  input[type=checkbox] {
    width: 22px; height: 22px; flex: 0 0 22px; margin: 0; cursor: pointer;
  }
  @media (forced-colors: none) {
    input[type=checkbox] {
      -webkit-appearance: none; appearance: none; background: var(--control);
      border: 1.5px solid var(--line); border-radius: 6px; display: grid; place-items: center;
    }
    input:checked { background: var(--cue); border-color: var(--cue); }
    input:checked::after {
      content: ""; width: 5px; height: 10px; border: solid white; border-width: 0 2.5px 2.5px 0;
      transform: translateY(-1px) rotate(45deg);
    }
  }`;
}
