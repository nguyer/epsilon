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
  inventory,
  removeLocalItem,
  type Category,
  type StorageRow,
} from "./storage";
import "../songs.css";
import "./storage.css";

function formatBytes(value: number, locale: string) {
  const index = value >= 1e9 ? 3 : value >= 1e6 ? 2 : value >= 1e3 ? 1 : 0;
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: ["byte", "kilobyte", "megabyte", "gigabyte"][index],
    unitDisplay: "short",
    maximumFractionDigits: 2,
  }).format(value / 1000 ** index);
}

export default function StorageSettings() {
  const user = useCurrentUser()!;
  const locale = useLanguage();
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
    const events = [offlineChanges, audioCache.changes];
    reload();
    for (const target of events) target.addEventListener("change", schedule);
    offlineChanges.addEventListener("removed", reload);
    window.addEventListener("focus", reload);
    return () => {
      active = false;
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
      video: tr("Video"),
      image: tr("Image"),
      font: tr("Font"),
      pdf: "PDF",
      thumbnail: tr("Thumbnail"),
    };
    return row.name || types[row.asset];
  }
  function detail(row: StorageRow) {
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
        {tr("used on this device")}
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
        </div>
        <div className="storage-legend">
          {categories.map((id) => (
            <div key={id}>
              <i data-category={id} />
              {names[id]} <span>{formatBytes(data.totals[id], locale)}</span>
            </div>
          ))}
        </div>
      </div>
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
                  {row.pending && (
                    <small>
                      {tr(
                        "Reconnect to sync pending changes before clearing this service.",
                      )}
                    </small>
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
