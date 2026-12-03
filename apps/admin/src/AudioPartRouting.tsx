import { t as tr } from "./i18n";
import { useEffect, useState } from "react";
import { useCurrentUser } from "./auth";
import {
  routingPartIds,
  stemPartLabels,
  type PartRouting,
  type AudioPreferenceApp,
} from "@church/music-model";
import { loadPartRoutes, savePartRoute } from "./audio/preferences";
import { routeValue, parseRoute } from "./audio/routing";
export function RouteOptions({ channels = 32 }: { channels?: number }) {
  return (
    <>
      {Array.from({ length: Math.floor(channels / 2) }, (_, pair) => (
        <option key={`s${pair}`} value={`stereo:${pair * 2}`}>
          {tr("Stereo")} {pair * 2 + 1}–{pair * 2 + 2}
        </option>
      ))}
      {Array.from({ length: channels }, (_, channel) => (
        <option key={`m${channel}`} value={`mono:${channel}`}>
          {tr("Mono")} {channel + 1}
        </option>
      ))}
    </>
  );
}
export function AudioPartRouting({
  app = "charts",
}: {
  app?: AudioPreferenceApp;
}) {
  const user = useCurrentUser();
  const [routes, setRoutes] = useState<PartRouting>({}),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    void loadPartRoutes(app)
      .then((value) => {
        if (active) {
          setRoutes(value.routes);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [app]);
  return (
    <section className="audio-part-routing">
      <h2>{tr("Default audio outputs")}</h2>
      <p>
        {tr(
          "Saved to your account. Song overrides take priority. Unavailable outputs use Stereo 1–2.",
        )}
      </p>
      <div className="part-routing-list">
        {routingPartIds.map((part) => (
          <label key={part}>
            {part === "unassigned"
              ? tr("Unassigned")
              : tr(stemPartLabels[part])}
            <select
              aria-label={tr("Default output for {v0}", {
                v0:
                  part === "unassigned"
                    ? tr("Unassigned")
                    : tr(stemPartLabels[part]),
              })}
              disabled={!loaded || busy}
              value={routeValue(
                routes[part] ?? { kind: "stereo", firstChannel: 0 },
              )}
              onChange={(event) => {
                setBusy(true);
                setError("");
                setSaved(false);
                void savePartRoute(
                  part,
                  parseRoute(event.target.value),
                  app,
                  user?.id,
                )
                  .then((value) => {
                    setRoutes(value.routes);
                    setSaved(true);
                  })
                  .catch((e) => setError(e.message))
                  .finally(() => setBusy(false));
              }}
            >
              <RouteOptions />
            </select>
          </label>
        ))}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {saved && <p role="status">{tr("Default outputs saved.")}</p>}
    </section>
  );
}
