import { useEffect, useId, useState } from "react";
import {
  musicalKeyLabel,
  type SongSchedulingHistory,
} from "@church/music-model";
import { api } from "./api";
import { getLanguage, t as tr } from "./i18n";
import { appLinkTarget } from "./routes";

export function SongHistory({
  songId,
  openService,
}: {
  songId: string;
  openService?: (path: string) => void;
}) {
  const heading = useId();
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<SongSchedulingHistory>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void api<SongSchedulingHistory>(
      "/songs/" + songId + "/scheduling-history?page=" + page,
      "GET",
      undefined,
      signal,
    )
      .then((result) => {
        if (!signal.aborted) setHistory(result);
      })
      .catch((err: Error) => {
        if (!signal.aborted) {
          setHistory(undefined);
          setError(err.message);
        }
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [page, songId]);

  function changePage(next: number) {
    setBusy(true);
    setError("");
    setPage(next);
  }

  const date = new Intl.DateTimeFormat(getLanguage(), {
    dateStyle: "medium",
    timeZone: "UTC",
  });

  return (
    <section
      className="song-history"
      aria-labelledby={heading}
      aria-busy={busy}
    >
      <h2 id={heading}>{tr("Scheduling history")}</h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!history && busy && <p role="status">{tr("Loading…")}</p>}
      {history?.entries.length ? (
        <div className="song-history-scroll">
          <table aria-labelledby={heading}>
            <thead>
              <tr>
                <th scope="col">{tr("Date")}</th>
                <th scope="col">{tr("Service name")}</th>
                <th scope="col">{tr("Service type")}</th>
                <th scope="col">{tr("Arrangement")}</th>
                <th scope="col">{tr("Key")}</th>
              </tr>
            </thead>
            <tbody>
              {history.entries.map((entry) => (
                <tr key={entry.id}>
                  <td>
                    <time dateTime={entry.date}>
                      {date.format(new Date(entry.date))}
                    </time>
                  </td>
                  <td>
                    {openService ? (
                      <a
                        className="song-history-link"
                        href={"/plans/services/" + entry.serviceId}
                        onClick={(event) => {
                          const path = appLinkTarget(event, false);
                          if (!path) return;
                          event.preventDefault();
                          openService(path);
                        }}
                      >
                        {entry.serviceName}
                      </a>
                    ) : (
                      entry.serviceName
                    )}
                  </td>
                  <td>{entry.serviceType || "—"}</td>
                  <td>{entry.arrangement}</td>
                  <td>{musicalKeyLabel(entry.key)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : history && !busy ? (
        <p>{tr("No scheduling history yet.")}</p>
      ) : null}
      {(page > 1 || history?.hasMore) && (
        <div className="song-history-pagination">
          <button
            type="button"
            className="secondary"
            disabled={busy || page === 1}
            onClick={() => changePage(page - 1)}
          >
            {tr("Previous page")}
          </button>
          <span aria-live="polite">{tr("Page {v0}", { v0: page })}</span>
          <button
            type="button"
            className="secondary"
            disabled={busy || !history?.hasMore}
            onClick={() => changePage(page + 1)}
          >
            {tr("Next page")}
          </button>
        </div>
      )}
    </section>
  );
}
