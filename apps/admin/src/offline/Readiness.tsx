import { useState } from "react";
import { useCurrentUser } from "../auth";
import { fileKey, nativeFiles, readJSON } from "../platform/files";
import { backgroundStatusKey, networkType } from "./native-policy";
import { useEffect, useRef } from "react";
import { usePreparation } from "./Preparation";
import type { Ready } from "./prepare";
import { AppIcon } from "../AppIcon";
import { t as tr } from "../i18n";
import { routeId } from "../routes";
import "./readiness.css";

export function currentService() {
  return routeId("plans") || routeId("slides") || routeId("charts");
}
function Pin({ id }: { id: string }) {
  const {
    options: { pins },
    configure,
  } = usePreparation();
  return (
    <label className="app-setting-check">
      <input
        type="checkbox"
        checked={pins.includes(id)}
        onChange={(e) =>
          configure({
            pins: e.target.checked
              ? [...pins, id]
              : pins.filter((s) => s !== id),
          })
        }
      />
      {tr("Keep on this device")}
    </label>
  );
}
function Details({ row: r }: { row: Ready }) {
  const status = (ok: boolean) => (ok ? tr("Ready") : tr("Not downloaded"));
  return (
    <div className="service-checks">
      <span>
        {tr("Service plan")}
        <small>{status(r.plan)}</small>
      </span>
      {r.charts !== undefined && (
        <span>
          {tr("Charts and PDFs")}
          <small>{status(r.charts)}</small>
        </span>
      )}
      {r.slides !== undefined && (
        <span>
          {tr("Slides")}
          <small>{status(r.slides)}</small>
        </span>
      )}
      {r.media !== undefined && (
        <span>
          {tr("Backgrounds, media and fonts")}
          <small>
            {r.media === 1 ? tr("Ready") : Math.floor(100 * r.media) + "%"}
          </small>
        </span>
      )}
      {r.missingAudio ? (
        <span>
          {tr("Tracks and pads")}
          <small>{tr("Partially downloaded")}</small>
        </span>
      ) : (
        !!r.tracks && (
          <span>
            {tr("Tracks and pads")}
            <small>{tr("{v0} of {v1}", { v0: r.saved, v1: r.tracks })}</small>
          </span>
        )
      )}
      {r.stale && <small role="alert">{tr("Outdated service")}</small>}
      {r.issues?.map((name, i) => (
        <small key={i}>{name}</small>
      ))}
      {!!r.missingTracks?.length && (
        <details>
          <summary>
            {tr("Missing audio files ({v0})", { v0: r.missingTracks.length })}
          </summary>
          {r.missingTracks.map((name, i) => (
            <div key={i}>{name}</div>
          ))}
        </details>
      )}
    </div>
  );
}
export function ServiceReadiness() {
  const {
    details,
    verified,
    verify,
    auditing,
    auditPercent,
    rows,
    errors,
    download,
    cancel,
    active,
    offline,
    scan,
  } = usePreparation();
  const section = useRef<HTMLElement>(null);
  const id = currentService();
  const row = rows.find((r) => r.id === id);
  const job = active?.id === id ? active : undefined;
  useEffect(() => {
    const panel = section.current?.closest("[popover]");
    const refresh = () => {
      if (panel?.matches(":popover-open")) scan.current();
    };
    panel?.addEventListener("toggle", refresh);
    return () => panel?.removeEventListener("toggle", refresh);
  }, [id, scan]);
  if (!id && !active) return null;
  return (
    <section ref={section} className="service-readiness">
      {id && (
        <>
          <strong>{tr("Offline readiness")}</strong>
          {row ? <Details row={row} /> : <small>{tr("Not downloaded")}</small>}
          <Pin id={id} />
        </>
      )}
      {active && (
        <div role="status">
          {rows.find((r) => r.id === active.id)?.title} ·{" "}
          {
            {
              plan: tr("Service plan"),
              charts: tr("Charts"),
              slides: tr("Slides"),
              audio: tr("Tracks and pads"),
            }[active.phase]
          }
          <div className="offline-meter">
            <div style={{ width: Math.round(100 * active.value) + "%" }} />
          </div>
        </div>
      )}
      {errors.includes(id) && (
        <small role="alert">
          {details[id] || tr("Some resources could not be downloaded.")}
        </small>
      )}
      {id && row && !active && (
        <button
          className="secondary"
          disabled={!!auditing}
          onClick={() => void verify(id)}
        >
          <AppIcon name="synced" />
          {auditing === id
            ? tr("Verifying downloads…") +
              (auditPercent ? " " + auditPercent + "%" : "")
            : tr("Verify downloads")}
        </button>
      )}
      {verified[id] &&
        !errors.includes(id) &&
        row &&
        !row.issues?.length &&
        !row.stale &&
        !active && <small role="status">{tr("Saved files verified")}</small>}
      {!offline &&
        (job || (!id && active) ? (
          <button className="secondary" onClick={() => cancel(active!.id)}>
            {tr("Cancel download")}
          </button>
        ) : (
          id && (
            <button
              className="secondary"
              disabled={!!auditing}
              onClick={() => download(id)}
            >
              <AppIcon name="download" />
              {tr("Download everything")}
            </button>
          )
        ))}
    </section>
  );
}
export function useBackgroundStatus() {
  const id = useCurrentUser()!.id;
  const [native, setNative] = useState(false);
  const [last, setLast] = useState<number>();
  useEffect(() => {
    if (!nativeFiles) return;
    const key = backgroundStatusKey(id);
    async function check() {
      setNative(!!(await networkType()));
      const data = await readJSON<[string, string][]>(
        "prefs",
        await fileKey(key),
      );
      setLast(Number(data?.find(([k]) => k === key)?.[1]) || undefined);
    }
    const refresh = () => void check().catch(() => {});
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [id]);
  return { native, last };
}
export function PreparationOptions({ native }: { native: boolean }) {
  const { options, configure, rows, errors } = usePreparation();
  function toggle(
    key: "enabled" | "assigned" | "audio" | "wifi" | "background",
    text: string,
  ) {
    return (
      <label className="app-setting-check">
        <input
          type="checkbox"
          checked={options[key]}
          onChange={(e) => configure({ [key]: e.target.checked })}
        />
        {text}
      </label>
    );
  }
  return (
    <div className="app-settings-group">
      <h2>{tr("Automatic downloads")}</h2>
      {native && toggle("background", tr("Background sync"))}
      {toggle("enabled", tr("Automatically download upcoming services"))}
      {options.enabled && (
        <>
          <label>
            {tr("Weeks ahead")}
            <select
              value={options.weeks}
              onChange={(e) => configure({ weeks: Number(e.target.value) })}
            >
              {[1, 2, 3, 4, 6, 8, 12].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          {toggle("assigned", tr("Only services I’m scheduled for"))}
          {toggle("audio", tr("Automatically download tracks and pads"))}
          {options.audio &&
            toggle("wifi", tr("Download audio over Wi-Fi only"))}
          {options.audio &&
            options.wifi &&
            !native &&
            !(navigator as Navigator & { connection?: { type?: string } })
              .connection?.type && (
              <small>
                {tr(
                  "Wi-Fi detection is unavailable. Use Download everything to save audio manually.",
                )}
              </small>
            )}
        </>
      )}
      {errors.length > 0 && (
        <p role="alert">{tr("Some resources could not be downloaded.")}</p>
      )}
      {options.pins.map((id) => (
        <div key={id}>
          <strong>
            {rows.find((r) => r.id === id)?.title ?? tr("Service")}
          </strong>
          <Pin id={id} />
        </div>
      ))}
    </div>
  );
}
