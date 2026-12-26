import { useEffect, useState } from "react";
import { api } from "./api";
import { formatBytes } from "./format-bytes";
import { t, useLanguage } from "./i18n";
import "./offline/storage.css";

const categories = ["media", "tracks", "pads", "pdfs", "scripture"] as const;
type Usage = {
  usedBytes: number;
  quotaBytes: number | null;
  categories?: Record<(typeof categories)[number], number>;
};

export function ServerStorage({
  compact = false,
  revision = 0,
}: {
  compact?: boolean;
  revision?: number;
}) {
  const [usage, setUsage] = useState<Usage>();
  const [error, setError] = useState("");
  const locale = useLanguage();
  useEffect(() => {
    const controller = new AbortController();
    void api<Usage>(
      compact ? "/media/capacity" : "/media/storage",
      "GET",
      undefined,
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          setUsage(result);
          setError("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [compact, revision]);
  if (compact && !usage?.quotaBytes) return null;
  const used = usage?.usedBytes ?? 0;
  const limit = usage?.quotaBytes;
  const names = {
    media: t("Media"),
    tracks: t("Tracks"),
    pads: t("Pads"),
    pdfs: t("PDFs"),
    scripture: t("Bible translations"),
  };
  const bar = (
    <div className="storage-bar" aria-hidden="true">
      <div
        className="server-storage-fill"
        style={{
          width: (limit ? Math.min(100, (used / limit) * 100) : 100) + "%",
        }}
      >
        {!compact &&
          categories.map((id) =>
            usage?.categories?.[id] ? (
              <div
                key={id}
                data-category={id}
                style={{ flex: usage.categories[id] }}
              />
            ) : null,
          )}
      </div>
    </div>
  );
  const totals = (
    <div className="server-storage-totals">
      <span>
        {limit
          ? t("{v0} of {v1} used", {
              v0: formatBytes(used, locale),
              v1: formatBytes(limit, locale),
            })
          : t("{v0} used", { v0: formatBytes(used, locale) })}
      </span>
      {limit && (
        <span>
          {t("{v0} remaining", {
            v0: formatBytes(Math.max(0, limit - used), locale),
          })}
        </span>
      )}
    </div>
  );
  if (compact)
    return (
      <div className="server-storage-sidebar">
        {bar}
        {totals}
      </div>
    );
  return (
    <section className="app-settings-group storage-summary">
      <h2>{t("Data usage")}</h2>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : !usage ? (
        <p role="status">{t("Calculating storage…")}</p>
      ) : (
        <>
          {totals}
          {bar}
          <div className="storage-legend">
            {categories.map((id) => (
              <div key={id}>
                <i data-category={id} />
                {names[id]}{" "}
                <span>{formatBytes(usage.categories?.[id] ?? 0, locale)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
