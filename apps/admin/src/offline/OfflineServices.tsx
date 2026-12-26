import { t as tr, getLanguage } from "../i18n";
import { useEffect, useState } from "react";
import { ClearCachedServicesButton } from "./ClearCachedServicesButton";
import { useCurrentUser } from "../auth";
import {
  offlineServices,
  cachedPdfSize,
  clearCachedChartServices,
  offlineChanges,
  verifyService,
  type SavedService,
  type ChartSummary,
} from "./store";
import { verifyOfflineShell } from "./shell";
import { storageSize } from "../musician/offline-status";
function useDownloads() {
  const user = useCurrentUser();
  const [records, setRecords] = useState<ChartSummary<SavedService>[]>([]),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (!user) return;
      void offlineServices
        .list(user.id)
        .then((records) => {
          if (active) {
            setRecords(records);
            setError("");
          }
        })
        .catch(() => {
          if (active) {
            setRecords([]);
            setError(
              tr("Downloaded services could not be read on this device."),
            );
          }
        });
    };
    const visible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    refresh();
    document.addEventListener("visibilitychange", visible);
    offlineChanges.addEventListener("change", refresh);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", visible);
      offlineChanges.removeEventListener("change", refresh);
    };
  }, [user?.id]);
  return { records, error };
}
export function OfflineServiceSettings({
  cleared,
}: {
  cleared: () => Promise<void>;
}) {
  const user = useCurrentUser()!,
    { records, error } = useDownloads();
  const [shell, setShell] = useState(tr("Checking offline launch…"));
  useEffect(() => {
    let active = true;
    void verifyOfflineShell()
      .then((status) => {
        if (active)
          setShell(
            status.updateReady
              ? tr(
                  "App is ready offline. An update is available; close all Epsilon tabs and windows, then reopen to install it.",
                )
              : tr("App is ready to launch offline."),
          );
      })
      .catch((error) => {
        if (active) setShell(error.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const bytes = records.reduce(
    (sum, record) =>
      sum +
      Object.values(record.pdfs).reduce((n, pdf) => n + cachedPdfSize(pdf), 0) +
      new Blob([JSON.stringify({ ...record, pdfs: {} })]).size,
    0,
  );
  return (
    <section className="offline-service-settings">
      <h2>{tr("Offline services")}</h2>
      <p role="status">{shell}</p>
      <p>
        {tr(
          "Charts saves each service you open while connected. Cached services expire after two weeks without use.",
        )}
      </p>
      <p>
        {storageSize(bytes)}{" "}
        {tr("used by cached services. Audio downloads are separate.")}
      </p>
      <ClearCachedServicesButton
        clear={async () => {
          const retained = await clearCachedChartServices(user.id);
          await cleared();
          return retained;
        }}
        disabled={!records.length}
      />
      {!records.length && <p>{tr("No services cached yet.")}</p>}
      <ul>
        {records.map((record) => {
          let complete = true;
          try {
            verifyService(record);
          } catch {
            complete = false;
          }
          return (
            <li key={record.key}>
              <a href={`/charts/services/${record.service.id}`}>
                {record.service.title}
              </a>
              <small>
                {complete
                  ? tr("Saved for offline use")
                  : tr("Cache incomplete")}{" "}
                · {new Date(record.savedAt).toLocaleString(getLanguage())}
              </small>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
