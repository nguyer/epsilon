import { verifyOfflineAccount } from "./account";
import { useEffect, useRef, useState } from "react";
import { useCurrentUser, useOfflineSession } from "../auth";
import {
  offlineServices,
  offlineChanges,
  offlineChanged,
  verifyService,
  type SavedService,
} from "./store";
import { downloadService } from "./download";
import { verifyOfflineShell } from "./shell";
import { storageSize } from "../musician/offline-status";
function useDownloads() {
  const user = useCurrentUser();
  const [records, setRecords] = useState<SavedService[]>([]),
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
            setError("Downloaded services could not be read on this device.");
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
export function DownloadService({ id }: { id: string }) {
  const user = useCurrentUser()!,
    offline = useOfflineSession();
  const { records, error: storageError } = useDownloads();
  const record = records.find((record) => record.service.id === id);
  const [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [progress, setProgress] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    let active = true;
    setReady(false);
    if (record)
      void (async () => {
        verifyOfflineAccount(localStorage, user.id);
        verifyService(record);
        await verifyOfflineShell();
        if (active) {
          setReady(true);
          setError("");
        }
      })().catch((error) => {
        if (active) setError(error.message);
      });
    return () => {
      active = false;
    };
  }, [record]);
  useEffect(() => () => controller.current?.abort(), []);
  return (
    <div className="charts-offline-action offline-service-action">
      {ready && <p role="status">Ready offline · Charts and PDFs</p>}
      {record && (
        <small>Saved {new Date(record.savedAt).toLocaleString()}</small>
      )}
      <button
        type="button"
        className="secondary"
        disabled={busy || offline}
        onClick={() => {
          const abort = new AbortController();
          controller.current = abort;
          setBusy(true);
          setError("");
          setProgress("Preparing…");
          void (async () => {
            verifyOfflineAccount(localStorage, user.id);
            await verifyOfflineShell();
            await navigator.storage?.persist?.().catch(() => false);
            await downloadService(user.id, id, abort.signal, (done, total) =>
              setProgress(`${done} / ${total}`),
            );
            await verifyOfflineShell();
            setReady(true);
          })()
            .catch((error) => {
              if (!abort.signal.aborted) setError(error.message);
            })
            .finally(() => {
              setBusy(false);
              controller.current = null;
            });
        }}
      >
        {busy
          ? `Downloading service… ${progress}`
          : record
            ? "Update downloaded service"
            : "Download service offline"}
      </button>
      {busy && (
        <button
          type="button"
          className="secondary"
          onClick={() => controller.current?.abort()}
        >
          Cancel download
        </button>
      )}
      {record && !busy && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            if (!confirm("Remove this service’s downloaded charts and PDFs?"))
              return;
            void offlineServices
              .remove(user.id, id)
              .then(offlineChanged)
              .catch((error) => setError(error.message));
          }}
        >
          Remove downloaded service
        </button>
      )}
      {(error || storageError) && <p role="alert">{error || storageError}</p>}
    </div>
  );
}
export function OfflineServiceSettings() {
  const user = useCurrentUser()!,
    { records, error } = useDownloads();
  const [shell, setShell] = useState("Checking offline launch…"),
    [failure, setFailure] = useState("");
  useEffect(() => {
    let active = true;
    void verifyOfflineShell()
      .then((status) => {
        if (active)
          setShell(
            status.updateReady
              ? "App is ready offline. An update is available; close all εpsilon tabs and windows, then reopen to install it."
              : "App is ready to launch offline.",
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
      Object.values(record.pdfs).reduce((n, blob) => n + blob.size, 0) +
      new Blob([JSON.stringify({ ...record, pdfs: {} })]).size,
    0,
  );
  return (
    <section className="offline-service-settings">
      <h2>Offline services</h2>
      <p role="status">{shell}</p>
      <p>
        On iPad, use Safari’s Share menu → Add to Home Screen. Download services
        while connected before going offline.
      </p>
      <p>
        {storageSize(bytes)} used by saved charts and PDFs. Audio downloads are
        separate.
      </p>
      {!records.length && <p>No services downloaded yet.</p>}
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
                {complete ? "Charts and PDFs saved" : "Download incomplete"} ·{" "}
                {new Date(record.savedAt).toLocaleString()}
              </small>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  if (
                    confirm(
                      `Remove the downloaded charts and PDFs for ${record.service.title}?`,
                    )
                  )
                    void offlineServices
                      .remove(user.id, record.service.id)
                      .then(offlineChanged)
                      .catch((error) => setFailure(error.message));
                }}
              >
                Remove
              </button>
            </li>
          );
        })}
      </ul>
      {!!records.length && (
        <button
          type="button"
          className="secondary"
          onClick={() => {
            if (
              confirm(
                "Remove all downloaded service charts and PDFs for your account on this device?",
              )
            )
              void offlineServices
                .remove(user.id)
                .then(offlineChanged)
                .catch((error) => setFailure(error.message));
          }}
        >
          Clear all downloaded services
        </button>
      )}
      {(error || failure) && <p role="alert">{error || failure}</p>}
    </section>
  );
}
