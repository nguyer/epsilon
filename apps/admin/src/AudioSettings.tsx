import "./songs.css";
import { useState } from "react";
import { WorkspaceTabs } from "./WorkspaceNavigation";
import { AudioPartRouting } from "./AudioPartRouting";
import { useAudioOptions } from "./audio/options";
import { t as tr } from "./i18n";
import { useOfflineSession } from "./auth";
export function AudioSettings() {
  const audio = useAudioOptions();
  const [selected, setSelected] = useState<"charts" | "slides">("charts");
  const split = audio.canSplit && audio.separateRoutes;
  const app = split ? selected : audio.sharedApp;
  const offline = useOfflineSession();
  return (
    <>
      <div className="app-settings-group">
        <label className="app-setting-check">
          <input
            type="checkbox"
            checked={audio.enabled}
            onChange={(e) => audio.setEnabled(e.target.checked)}
          />
          {tr("Enable tracks")}
        </label>
      </div>
      <div className="app-settings-group">
        <h2>{tr("Playback bar buttons")}</h2>
        {(["stop", "fade", "pad"] as const).map((option) => (
          <label className="app-setting-check" key={option}>
            <input
              type="checkbox"
              checked={audio[option]}
              onChange={(e) => audio.change({ [option]: e.target.checked })}
            />
            {{ stop: tr("Stop"), fade: tr("Fade out"), pad: tr("Pad") }[option]}
          </label>
        ))}
      </div>
      <div className="app-settings-group">
        <label>
          {tr("Fade in/out (seconds)")}
          <input
            type="number"
            min={0}
            max={60}
            step={0.5}
            defaultValue={audio.seconds}
            onChange={(event) => {
              const seconds = event.target.valueAsNumber;
              if (Number.isFinite(seconds))
                audio.change({ seconds: Math.max(0, Math.min(seconds, 60)) });
            }}
            onBlur={(e) => (e.target.value = String(audio.seconds))}
          />
        </label>
        <label className="app-setting-check">
          <input
            type="checkbox"
            checked={audio.eased}
            onChange={(e) => audio.change({ eased: e.target.checked })}
          />
          {tr("Ease fades")}
        </label>
      </div>
      {audio.enabled && !offline && (
        <section className="audio-part-routing">
          <h2>{tr("Default audio outputs")}</h2>
          {audio.canSplit && (
            <label className="app-setting-check">
              <input
                type="checkbox"
                checked={split}
                onChange={(e) => {
                  audio.change({ separateRoutes: e.target.checked });
                  setSelected("charts");
                }}
              />
              {tr("Separate output routing for Slides and Charts")}
            </label>
          )}
          {split ? (
            <div className="resource-type-panel">
              <div className="arrangement-tabs">
                <WorkspaceTabs
                  label={tr("Default audio outputs")}
                  items={[
                    { id: "charts", label: tr("Charts") },
                    { id: "slides", label: tr("Slides") },
                  ]}
                  value={app}
                  choose={(id) =>
                    setSelected(id === "slides" ? "slides" : "charts")
                  }
                />
              </div>
              <div className="resource-type-body">
                <AudioPartRouting key={app} app={app} />
              </div>
            </div>
          ) : (
            <AudioPartRouting key={app} app={app} />
          )}
        </section>
      )}
    </>
  );
}
