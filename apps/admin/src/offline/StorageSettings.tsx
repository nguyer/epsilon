import { usePreparation } from "./Preparation";
import { GB, spaceError } from "./capacity";
import { catalogEvents } from "./catalog";
import { transferEvents } from "./transfers";
import { OfflineDiagnostics } from "./OfflineDiagnostics";
import { PreparationOptions, useBackgroundStatus } from "./Readiness";
import { formatBytes } from "../format-bytes";
import { useEffect, useState } from "react";
import { useCurrentUser } from "../auth";
import { useConfirmation } from "../Confirmation";
import { AlbumArtwork } from "../AlbumArtwork";
import { AppIcon } from "../AppIcon";
import { WorkspaceTabs } from "../WorkspaceNavigation";
import { t as tr, useLanguage } from "../i18n";
import { audioCache } from "../audio/range-cache";
import { offlineChanges } from "./store";
import {
  categories,
  clearUnused,
  inventory,
  removeLocalItem,
  type Category,
  type StorageRow,
} from "./storage";
import "../songs.css";
import "./storage.css";

export default function StorageSettings() {
  const user = useCurrentUser()!;
  const { options, configure } = usePreparation();
  const locale = useLanguage();
  const background = useBackgroundStatus();
  const confirm = useConfirmation();
  const [tab, setTab] = useState<Category>("charts");
  const [data, setData] = useState<Awaited<ReturnType<typeof inventory>>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const names = {
    charts: tr("Charts"),
    slides: tr("Slides"),
    tracks: tr("Tracks"),
    pads: tr("Pads"),
    other: tr("Other"),
  };
  useEffect(() => {
    let active = true;
    let generation = 0;
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(reload, 200);
    }
    function reload() {
      window.clearTimeout(timer);
      const current = ++generation;
      void inventory(user.id)
        .then((result) => {
          if (active && generation === current) setData(result);
        })
        .catch(() => {
          if (active) setError(tr("Could not read device storage."));
        });
    }
    const events = [offlineChanges, audioCache.changes, transferEvents];
    reload();
    catalogEvents.addEventListener("progress", schedule);
    for (const target of events) target.addEventListener("change", schedule);
    offlineChanges.addEventListener("removed", reload);
    window.addEventListener("focus", reload);
    return () => {
      active = false;
      catalogEvents.removeEventListener("progress", schedule);
      window.clearTimeout(timer);
      offlineChanges.removeEventListener("removed", reload);
      for (const target of events)
        target.removeEventListener("change", schedule);
      window.removeEventListener("focus", reload);
    };
  }, [user.id]);
  const rows = data?.rows.filter((row) => row.kind === tab) ?? [];
  function title(row: StorageRow) {
    if (row.kind !== "other") return row.name;
    const types = {
      upload: tr("Pending upload"),
      video: tr("Video"),
      image: tr("Image"),
      font: tr("Font"),
      pdf: "PDF",
      thumbnail: tr("Thumbnail"),
    };
    return row.name || types[row.asset];
  }
  function detail(row: StorageRow) {
    if (row.kind === "other" && row.asset === "upload") return row.detail;
    if (row.kind === "other")
      return new Date(row.accessed).toLocaleString(locale);
    if (row.date)
      return new Date(row.date + "T12:00:00").toLocaleDateString(locale, {
        dateStyle: "medium",
      });
    return row.detail;
  }
  async function remove(row: StorageRow) {
    if (busy) return;
    const item = [title(row), detail(row)].filter(Boolean).join(" · ");
    if (
      !(await confirm(
        tr("Remove the offline copy of {v0} from this device?", { v0: item }),
      ))
    )
      return;
    setBusy(true);
    setError("");
    try {
      if (!(await removeLocalItem(user.id, row)))
        setError(
          tr("Reconnect to sync pending changes before clearing this service."),
        );
    } catch {
      setError(tr("Could not remove the offline copy."));
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return error ? (
      <p role="alert">{error}</p>
    ) : (
      <p role="status">{tr("Calculating storage…")}</p>
    );
  return (
    <>
      <div className="app-settings-group storage-summary">
        <strong>{formatBytes(data.total, locale)}</strong>{" "}
        {options.limitGB
          ? tr("of {v0} used on this device", {
              v0: formatBytes(options.limitGB * GB, locale),
            })
          : tr("used on this device")}
        <div className="storage-bar" aria-hidden="true">
          {categories.map(
            (id) =>
              data.totals[id] > 0 && (
                <div
                  key={id}
                  data-category={id}
                  style={{ flex: data.totals[id] }}
                />
              ),
          )}
          {options.limitGB * GB > data.total && (
            <div style={{ flex: options.limitGB * GB - data.total }} />
          )}
        </div>
        <div className="storage-legend">
          {categories.map((id) => (
            <div key={id}>
              <i data-category={id} />
              {names[id]} <span>{formatBytes(data.totals[id], locale)}</span>
            </div>
          ))}
        </div>
        <label>
          {tr("Offline storage limit (GB)")}
          <input
            type="number"
            min="0.1"
            step="0.1"
            placeholder={tr("No limit")}
            defaultValue={options.limitGB || ""}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const field = e.currentTarget;
              if (
                (field.validity.valid &&
                  Number.isSafeInteger(Math.round(field.valueAsNumber * GB))) ||
                field.value === ""
              ) {
                if (Number(field.value) !== options.limitGB)
                  configure({ limitGB: Number(field.value) });
              } else field.value = String(options.limitGB || "");
            }}
          />
        </label>
        <small>
          {tr(
            "Leave blank for no limit. When space is needed, older automatic downloads are removed first.",
          )}
        </small>
        {options.limitGB > 0 && data.total >= options.limitGB * GB * 0.9 && (
          <small role="alert">
            {data.total >= options.limitGB * GB
              ? spaceError()
              : tr("Offline storage is almost full.")}
          </small>
        )}
        {data.missing.length > 0 && (
          <p>
            {tr("Missing slide resources: {v0}", {
              v0: data.missing.join(", "),
            })}
          </p>
        )}
        {data.reclaimable > 0 && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={async () => {
              if (
                !(await confirm(
                  tr(
                    "Clear cached files unused for a week? Saved presentations and pending uploads will be kept.",
                  ),
                ))
              )
                return;
              setBusy(true);
              setError("");
              try {
                await clearUnused(user.id);
              } catch {
                setError(tr("Could not remove the offline copy."));
              } finally {
                setBusy(false);
              }
            }}
          >
            {tr("Clear unused files ({v0})", {
              v0: formatBytes(data.reclaimable, locale),
            })}
          </button>
        )}
      </div>
      <OfflineDiagnostics {...background} />
      <PreparationOptions native={background.native} />
      <section className="resource-type-panel storage-items">
        <div className="arrangement-tabs">
          <WorkspaceTabs
            items={categories.map((id) => ({ id, label: names[id] }))}
            value={tab}
            label={tr("Storage")}
            choose={(id) => {
              const selected = categories.find((c) => c === id);
              if (selected) {
                setTab(selected);
                setError("");
              }
            }}
          />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {rows.map((row) => {
          const subtitle = detail(row);
          const label = tr("Remove offline copy of {v0}", { v0: title(row) });
          return (
            <div className="storage-item" key={row.kind + ":" + row.id}>
              <div className="storage-description">
                {row.kind === "tracks" && (
                  <AlbumArtwork covers={row.art ? [row.art] : []} />
                )}
                <div>
                  {title(row)}
                  {subtitle && <small>{subtitle}</small>}
                  {row.kind === "other" && row.asset === "upload" ? (
                    <small>{tr("Pending upload")}</small>
                  ) : (
                    row.pending && (
                      <small>
                        {tr(
                          "Reconnect to sync pending changes before clearing this service.",
                        )}
                      </small>
                    )
                  )}
                </div>
              </div>
              <span>{formatBytes(row.bytes, locale)}</span>
              <button
                type="button"
                className="secondary"
                aria-label={label}
                title={label}
                disabled={busy || row.pending}
                onClick={() => void remove(row)}
              >
                <AppIcon name="trash" />
              </button>
            </div>
          );
        })}
        {tab === "other" && data.overhead > 0 && (
          <p className="muted">
            {tr("App files and storage overhead")} ·{" "}
            {formatBytes(data.overhead, locale)}
          </p>
        )}
        {!rows.length && !(tab === "other" && data.overhead > 0) && (
          <p className="muted">{tr("No cached items.")}</p>
        )}
      </section>
    </>
  );
}
