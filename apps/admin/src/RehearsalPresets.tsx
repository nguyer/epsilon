import { useEffect, useState } from "react";
import type {
  Resource,
  RehearsalMix,
  RehearsalPreset,
  RehearsalPresetLibrary,
} from "@church/music-model";
import {
  readPresetLibrary,
  savePreset,
  preparePreset,
  resolvePreset,
  routeAvailable,
  routeValue,
  parseRoute,
  unresolvedTracks,
  type PresetPlan,
} from "./audio/presets";

export function RehearsalPresets({
  arrangementId,
  stems,
  channels,
  busy,
  snapshot,
  stop,
  apply,
  block,
}: {
  arrangementId: string;
  stems: Resource[];
  channels: number;
  busy: boolean;
  snapshot: () => RehearsalMix;
  stop: () => void;
  apply: (mix: RehearsalMix) => void;
  block: (blocked: boolean) => void;
}) {
  const [library, setLibrary] = useState<RehearsalPresetLibrary>({
    version: 1,
    presets: [],
  });
  const [storageReady, setStorageReady] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [selected, setSelected] = useState(""),
    [name, setName] = useState(""),
    [pending, setPending] = useState<PresetPlan | null>(null);
  useEffect(() => {
    try {
      setLibrary(readPresetLibrary(window.localStorage));
      setStorageReady(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const presets = library.presets.filter(
    (p) => p.arrangementId === arrangementId,
  );
  const locked = busy || !!pending || !storageReady;
  function save(update: boolean) {
    setError("");
    setMessage("");
    try {
      const id = update
        ? selected
        : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join("");
      const preset: RehearsalPreset = {
        id,
        name,
        arrangementId,
        mix: snapshot(),
      };
      const next = savePreset(window.localStorage, preset, update);
      setLibrary(next);
      setSelected(id);
      setName(name.trim());
      setMessage("Preset saved on this browser/device.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save preset.");
    }
  }
  function finish(plan: PresetPlan) {
    apply(resolvePreset(plan, channels));
    setPending(null);
    block(false);
    setMessage(
      `Preset loaded. Playback remains stopped.${plan.removed ? ` ${plan.removed} saved stem(s) are no longer active and were left out.` : ""}`,
    );
  }
  function load() {
    stop();
    setError("");
    setMessage("");
    try {
      const latest = readPresetLibrary(window.localStorage);
      setLibrary(latest);
      const preset = latest.presets.find((p) => p.id === selected);
      if (!preset) throw new Error("Choose an available preset.");
      const plan = preparePreset(preset, arrangementId, stems);
      setName(preset.name);
      if (unresolvedTracks(plan, channels).length) {
        setPending(plan);
        block(true);
      } else finish(plan);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="preset-panel" aria-label="Rehearsal presets">
      <h3>Saved presets</h3>
      <p className="muted">
        Saved for this arrangement on this device, in this browser. Presets do
        not sync between devices. Loading stops playback.
      </p>
      <label>
        Saved preset
        <select
          value={selected}
          disabled={locked}
          onChange={(e) => {
            setSelected(e.target.value);
            const preset = presets.find((p) => p.id === e.target.value);
            setName(preset?.name ?? "");
            setMessage("");
          }}
        >
          <option value="">Choose a preset</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="secondary"
        disabled={locked || !selected}
        onClick={load}
      >
        Load preset
      </button>
      <label>
        Preset name
        <input
          value={name}
          disabled={locked}
          maxLength={80}
          placeholder="Zoom L6max or personal rehearsal"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="transport">
        <button
          type="button"
          disabled={locked || !name.trim()}
          onClick={() => save(false)}
        >
          Save new preset
        </button>
        <button
          type="button"
          className="secondary"
          disabled={locked || !selected || !name.trim()}
          onClick={() => save(true)}
        >
          Update selected preset
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {pending && (
        <div className="preset-review" role="alert">
          <h4>Review preset routing</h4>
          <p>
            Playback is blocked. Some saved outputs are unavailable, or new
            stems need an output. Choose a valid route for each highlighted
            stem. The saved preset will stay unchanged until you explicitly save
            an update.
          </p>
          {stems.map((stem) => {
            const route = pending.tracks[stem.id].route;
            const valid = routeAvailable(route, channels);
            return (
              <label key={stem.id}>
                {stem.name}
                {!valid ? " — choose an output" : ""}
                <select
                  aria-label={`Preset output for ${stem.name}`}
                  value={route ? routeValue(route) : ""}
                  onChange={(e) =>
                    setPending({
                      ...pending,
                      tracks: {
                        ...pending.tracks,
                        [stem.id]: {
                          ...pending.tracks[stem.id],
                          route: parseRoute(e.target.value),
                        },
                      },
                    })
                  }
                >
                  {!valid && (
                    <option value={route ? routeValue(route) : ""} disabled>
                      {route
                        ? `Unavailable: ${route.kind === "mono" ? "mono " + (route.channel + 1) : "stereo " + (route.firstChannel + 1) + "–" + (route.firstChannel + 2)}`
                        : "New stem — choose output"}
                    </option>
                  )}
                  {Array.from(
                    { length: Math.floor(channels / 2) },
                    (_, pair) => (
                      <option key={"s" + pair} value={"stereo:" + pair * 2}>
                        Stereo {pair * 2 + 1}–{pair * 2 + 2}
                      </option>
                    ),
                  )}
                  {Array.from({ length: channels }, (_, channel) => (
                    <option key={"m" + channel} value={"mono:" + channel}>
                      Mono {channel + 1}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <div className="transport">
            <button
              type="button"
              disabled={!!unresolvedTracks(pending, channels).length}
              onClick={() => {
                try {
                  finish(pending);
                  setError("");
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              Apply adjusted preset
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setPending(null);
                block(false);
                setMessage(
                  "Preset loading cancelled. Previous mix retained; playback is stopped.",
                );
              }}
            >
              Cancel preset load
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
