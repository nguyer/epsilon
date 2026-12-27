import { useLanguage, t as tr } from "../i18n";
import { useLastSync, useSyncStatus } from "./PlanSync";
import { usePreparation } from "./Preparation";
import { queueSummary } from "./diagnostics";
import { retryTransfer } from "./transfers";

export function OfflineDiagnostics({
  native,
  last,
}: {
  native: boolean;
  last?: number;
}) {
  const info = useSyncStatus(),
    p = usePreparation(),
    locale = useLanguage();
  const { changes, transfers } = queueSummary(info, p);
  const time = Math.max(useLastSync(), last ?? 0);
  const failures: string[] = [];
  const needsReview =
    info.planIssue ||
    info.songs.issue ||
    (!info.editing && info.slides.issue) ||
    info.catalog.issue;
  if (info.conflicts)
    failures.push(
      info.conflicts === 1
        ? tr("1 conflict requires review")
        : tr("{count} conflicts require review", { count: info.conflicts }),
    );
  for (const job of info.catalog.jobs)
    if (job.error) failures.push(job.title + " · " + job.error);
  for (const item of info.uploads.items)
    if (item.error) failures.push(item.name + " · " + item.error);
  if (info.planIssue)
    failures.push(
      tr(
        "Your changes are saved on this device. A newer service revision or a connection problem prevented syncing.",
      ),
    );
  if (info.songs.issue)
    failures.push(tr("Song edits could not be applied. Review the changes."));
  if (info.slides.issue)
    failures.push(tr("Slide edits could not be applied. Review the changes."));
  if (info.charts.issue)
    failures.push(tr("Charts could not sync annotations or preferences."));
  if (p.catalogs.status === "failed")
    failures.push(tr("Some app catalogs could not be updated."));
  if (p.checkFailed)
    failures.push(tr("Could not check assignments and upcoming services."));
  if (p.responseError) failures.push(p.responseError);
  for (const key of p.errors)
    failures.push(
      (p.rows.find((r) => r.id === key)?.title ?? tr("Service")) +
        " · " +
        (p.details[key] || tr("Some resources could not be downloaded.")),
    );
  const date = (v: number) => new Date(v).toLocaleString(locale);
  const background = !native
    ? tr("Only while Epsilon is open")
    : !p.options.background
      ? tr("Disabled")
      : last
        ? tr("Last background sync: {v0}", { v0: date(last) })
        : tr("Waiting for the first background sync");
  return (
    <div className="app-settings-group offline-diagnostics">
      <h2>{tr("Offline diagnostics")}</h2>
      <dl>
        <dt>{tr("Last successful sync")}</dt>
        <dd>{time ? date(time) : tr("No successful sync recorded")}</dd>
        <dt>{tr("Pending changes")}</dt>
        <dd>{changes}</dd>
        <dt>{tr("Pending transfers")}</dt>
        <dd>{transfers}</dd>
        <dt>{tr("Background sync")}</dt>
        <dd>{background}</dd>
      </dl>
      {info.offline ? (
        <small>{tr("Offline")}</small>
      ) : info.autoRetry ? (
        <small>{tr("Retrying automatically")}</small>
      ) : null}
      {failures.length > 0 && (
        <>
          <strong>{tr("Sync issues")}</strong>
          <ul>
            {failures.map((message, i) => (
              <li key={i}>{message}</li>
            ))}
          </ul>
          {!info.offline && (
            <div className="diagnostic-actions">
              {needsReview && (
                <button type="button" onClick={info.review}>
                  {tr("Review changes")}
                </button>
              )}
              <button
                className="secondary"
                type="button"
                disabled={info.busy || !!p.auditing}
                onClick={() => {
                  for (const item of info.uploads.items)
                    if (item.error)
                      void retryTransfer(info.uploads.user, item).catch(
                        () => {},
                      );
                  p.retryPreparation();
                  info.retry();
                }}
              >
                {tr("Retry sync")}
              </button>
            </div>
          )}
        </>
      )}
      <small>
        {tr("Check saved services on this device. Repairs resume when online.")}
      </small>
      <div className="diagnostic-actions">
        {p.auditing ? (
          <>
            <span role="status">
              {tr("Verifying downloads…")} {p.auditPercent}%
            </span>
            <button className="secondary" type="button" onClick={p.cancelAudit}>
              {tr("Cancel")}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={!!p.active || !p.rows.length}
              onClick={() => void p.verify()}
            >
              {tr("Verify and repair")}
            </button>
            {p.active ? (
              <span role="status">
                {tr("Downloading")} ·{" "}
                {p.rows.find((r) => r.id === p.active?.id)?.title}
              </span>
            ) : (
              p.auditResult.length > 0 &&
              p.auditResult.every(
                (id) =>
                  p.verified[id] &&
                  !p.errors.includes(id) &&
                  p.rows.some((row) => row.id === id),
              ) && <small role="status">{tr("Saved files verified")}</small>
            )}
          </>
        )}
      </div>
    </div>
  );
}
