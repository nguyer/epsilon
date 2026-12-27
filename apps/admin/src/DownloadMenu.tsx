import { cancelTransfer, retryTransfer } from "./offline/transfers";
import { usePreparation } from "./offline/Preparation";
import { ServiceReadiness, currentService } from "./offline/Readiness";
import { useState, useEffect } from "react";
import { queueSummary } from "./offline/diagnostics";
import { useConfirmation } from "./Confirmation";
import { AppIcon } from "./AppIcon";
import type { Resource } from "@church/music-model";
import type { SavedAudio } from "./audio/device-store";
import { ActionPopover, type PopoverAction } from "./SidebarItemMenu";
import { t as tr } from "./i18n";
import { audioDownloadStatus } from "./musician/offline-status";
import type { useTrackDownloads } from "./musician/ServiceAudioCache";

import "./download-menu.css";
import { useSyncStatus } from "./offline/PlanSync";
import { syncState, type SyncState } from "./offline/sync-state";
import type { QueueItem } from "./offline/sync-state";
function changeCount(count: number) {
  return count === 1 ? tr("1 change") : tr("{count} changes", { count });
}
function QueueGroup({ label, items }: { label: string; items: QueueItem[] }) {
  if (!items.length) return null;
  return (
    <div className="sync-group">
      <strong>{label}</strong>
      {items.map((item) => (
        <div key={item.id} className="sync-entry">
          <span>{item.title}</span>
          <small>{changeCount(item.count ?? 1)}</small>
        </div>
      ))}
    </div>
  );
}

function stateLabel(state: SyncState) {
  switch (state) {
    case "attention":
      return tr("Needs attention");
    case "queued":
      return tr("Waiting to sync");
    case "syncing":
      return tr("Syncing…");
    case "offline":
      return tr("Offline");
    case "available":
      return tr("Not downloaded");
    case "downloading":
      return tr("Downloading…");
    default:
      return tr("Up to date");
  }
}
type SyncProps = {
  connection?: string;
  disconnected?: boolean;
  reconnecting?: boolean;
};

// Opening a presentation also connects its socket and reads cached assets.
function useSustainedActivity(active: boolean) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), 500);
    return () => clearTimeout(timer);
  }, [active]);
  return active && visible;
}
function SyncMenu({
  overview = false,
  connection,
  disconnected,
  reconnecting,
  children,
  actions = [],
  complete,
  downloading = false,
  missing = false,
  downloadIssue = false,
}: SyncProps & {
  overview?: boolean;
  children?: React.ReactNode;
  actions?: PopoverAction[];
  complete?: boolean;
  downloading?: boolean;
  missing?: boolean;
  downloadIssue?: boolean;
}) {
  const info = useSyncStatus();
  const preparation = usePreparation();
  const id = currentService();
  const readiness = preparation.rows.find((r) => r.id === id);
  if (readiness?.stale || readiness?.issues?.length) missing = true;
  const preparing = useSustainedActivity(!!preparation.active);
  downloading ||= preparing;
  const connecting = useSustainedActivity(!!reconnecting);
  const { catalogs, checking, checkFailed, errors } = preparation;
  const preparationIssue =
    overview &&
    (catalogs.status === "failed" || checkFailed || errors.length > 0);
  downloadIssue ||= overview
    ? !info.offline && preparationIssue
    : errors.includes(id);
  const { charts } = info;
  const { groups, total } = queueSummary(info, preparation);
  const { uploads } = info;
  const confirmUpload = useConfirmation();
  const offline = info.offline || !!disconnected;
  const working =
    (overview &&
      !offline &&
      (checking ||
        catalogs.status === "loading" ||
        catalogs.status === "retrying")) ||
    !!preparation.auditing ||
    info.busy ||
    connecting;
  const problem =
    !offline &&
    (info.catalog.issue ||
      info.songs.issue ||
      info.planIssue ||
      (!info.editing && info.slides.issue));
  const issue =
    uploads.items.some((t) => t.error) ||
    problem ||
    downloadIssue ||
    (!offline && charts.issue);
  const pending = total > 0;
  const state = syncState({
    offline,
    pending,
    working,
    issue,
    downloading,
    missing,
  });
  const label = stateLabel(state);
  const detail = connection ?? (offline ? tr("Offline") : tr("Connected"));
  const items = [...actions];
  if (problem)
    items.unshift({
      id: "review",
      label: tr("Review changes"),
      icon: "attention",
      choose: info.review,
    });
  if (
    !offline &&
    !working &&
    (preparationIssue ||
      problem ||
      charts.issue ||
      charts.notes.pending ||
      charts.transpose.length)
  )
    items.push({
      id: "retry",
      label: tr("Retry sync"),
      icon: "reload",
      choose: () => {
        if (preparationIssue) preparation.retryPreparation();
        info.retry();
      },
    });
  return (
    <ActionPopover
      label={tr("Sync and downloads") + " · " + label}
      icon={state}
      className={
        "toolbar-icon-button download-toggle sync-" +
        state +
        (complete && !missing && !issue && !pending && !working && !downloading
          ? " downloads-complete"
          : "")
      }
      actions={items}
    >
      <div className="offline-status">
        <section className="sync-status" role="status">
          <div className="sync-heading">
            <AppIcon name={state} />
            <strong>{label}</strong>
            {detail !== label && <span>{detail}</span>}
          </div>
          {overview && !offline && (
            <>
              {catalogs.status === "loading" && (
                <small>
                  {tr("Syncing app catalogs · {v0} of {v1}", {
                    v0: catalogs.done,
                    v1: catalogs.total,
                  })}
                </small>
              )}
              {catalogs.status === "failed" && (
                <small>{tr("Some app catalogs could not be updated.")}</small>
              )}
              {checkFailed && (
                <small>
                  {tr("Could not check assignments and upcoming services.")}
                </small>
              )}
              {errors.length > 0 &&
                errors.map((key) => (
                  <small key={key}>
                    {preparation.rows.find((row) => row.id === key)?.title ??
                      tr("Service")}{" "}
                    ·{" "}
                    {preparation.details[key] ||
                      tr("Some resources could not be downloaded.")}
                  </small>
                ))}
            </>
          )}
          {problem && info.conflicts > 0 && (
            <strong>
              {info.conflicts === 1
                ? tr("1 conflict requires review")
                : tr("{count} conflicts require review", {
                    count: info.conflicts,
                  })}
            </strong>
          )}
          {pending && (
            <div className="sync-queue">
              <small>
                {tr("Pending changes")} · {total}
              </small>
              {uploads.items.map((t) => (
                <div key={t.id} className="transfer-row">
                  <div>
                    <strong>{t.name}</strong>
                    <small>
                      {t.title} · {Math.floor((t.offset * 100) / t.bytes)}%
                    </small>
                    <progress value={t.offset} max={t.bytes} />
                    {t.error && <small role="alert">{t.error}</small>}
                  </div>
                  {t.error && (
                    <button
                      type="button"
                      disabled={offline}
                      aria-label={tr("Retry")}
                      onClick={() => void retryTransfer(uploads.user, t)}
                    >
                      <AppIcon name="reload" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={tr("Cancel upload")}
                    onClick={async () => {
                      if (
                        await confirmUpload(
                          tr(
                            "Cancel the upload and remove the local copy of {v0}?",
                            { v0: t.name },
                          ),
                        )
                      )
                        await cancelTransfer(uploads.user, t);
                    }}
                  >
                    <AppIcon name="close" />
                  </button>
                </div>
              ))}
              {groups.map((group) => (
                <QueueGroup key={group.label} {...group} />
              ))}
            </div>
          )}
          {((info.autoRetry && !working) ||
            (overview &&
              !offline &&
              (catalogs.status === "retrying" || checkFailed))) && (
            <small>{tr("Retrying automatically")}</small>
          )}
          {info.editing && info.slides.queue.length > 0 && !offline && (
            <small>{tr("Finish editing to sync slides.")}</small>
          )}
          {offline && pending && <small>{tr("Saved on this device")}</small>}
        </section>
        {children}
        <ServiceReadiness />
      </div>
    </ActionPopover>
  );
}

export function AppSyncMenu({ ready }: { ready?: boolean }) {
  return <SyncMenu overview missing={ready === false} />;
}

type Scope = {
  resources: Resource[] | null;
  arrangementIds: string[];
  pads?: Resource[];
  chart?: (signal: AbortSignal) => Promise<void>;
};
export function DownloadMenu({
  app,
  connection,
  disconnected,
  reconnecting,
  content,
  changeContent,
  cancelContent,
  working,
  available,
  downloads,
  track,
  service,
  savedAudio,
  cacheOnly,
  powerPoint,
  error,
}: SyncProps & {
  app: "charts" | "slides";
  content: number;
  changeContent?: (clear: boolean, signal: AbortSignal) => Promise<void>;
  cancelContent?: () => void;
  working: boolean;
  available: boolean;
  downloads: ReturnType<typeof useTrackDownloads>;
  track?: Scope;
  service?: Scope;
  savedAudio: SavedAudio[];
  cacheOnly: boolean;
  powerPoint?: () => void;
  error?: string;
}) {
  const actions: PopoverAction[] = [];
  function status(scope?: Scope) {
    if (!scope?.resources?.length) return { ready: false, progress: 0 };
    return audioDownloadStatus(
      [...scope.resources, ...(scope.pads ?? [])],
      savedAudio,
      downloads.job,
      downloads.progress,
    );
  }
  const current = status(track),
    all = status(service);
  function audioAction(scope: Scope, id: "track" | "service") {
    const { resources, arrangementIds, pads, chart } = scope;
    const clear =
      (id === "track" ? current : all).ready ||
      (cacheOnly &&
        !!resources?.some((r) => savedAudio.some((f) => f.id === r.id)));
    return {
      confirmation: clear
        ? id === "track"
          ? tr("Remove this downloaded track from this device?")
          : tr(
              "Remove all downloaded tracks for this service from this device?",
            )
        : undefined,
      label:
        id === "track"
          ? clear
            ? tr("Clear downloaded track")
            : tr("Download track")
          : clear
            ? tr("Clear all downloaded tracks for this service")
            : tr("Download all tracks for this service"),
      disabled: downloads.busy || !resources?.length || (cacheOnly && !clear),
      choose: () => {
        if (resources)
          void downloads.run(resources, arrangementIds, clear, pads, chart);
      },
    };
  }
  const hasService = !!service?.resources?.length;
  const hasTrack = !!track?.resources?.length;
  const showCurrent =
    hasTrack &&
    (!hasService || service!.resources!.length !== track!.resources!.length);
  const [pending, setPending] = useState<AbortController>();
  const [contentError, setContentError] = useState("");
  const ready = available && content === 1;
  const contentAction = {
    label:
      app === "charts"
        ? ready
          ? tr("Clear downloaded charts")
          : tr("Download charts")
        : ready
          ? tr("Clear downloaded slides")
          : tr("Download slides"),
    confirmation: ready
      ? app === "charts"
        ? tr("Remove the downloaded charts from this device?")
        : tr("Remove the downloaded slides from this device?")
      : undefined,
    disabled: !!pending || !changeContent || working || (!ready && cacheOnly),
    choose: async () => {
      if (!changeContent) return;
      const controller = new AbortController();
      setPending(controller);
      setContentError("");
      try {
        await changeContent(ready, controller.signal);
      } catch (e) {
        if (!controller.signal.aborted)
          setContentError(
            e instanceof Error
              ? e.message
              : tr("Could not clear cached services."),
          );
      } finally {
        setPending(undefined);
      }
    },
  };
  const downloading = downloads.progress !== null;
  const preparing = useSustainedActivity(!ready && working);
  const savingContent = !ready && (working || !!pending);
  const cached = usePreparation().rows.find((r) => r.id === currentService());
  const checkingCopy =
    working &&
    !pending &&
    !preparing &&
    (app === "charts" ? cached?.charts : cached?.slides && cached.media === 1);
  const complete =
    ready &&
    !error &&
    service?.resources !== null &&
    (!hasService || all.ready) &&
    (!hasTrack || current.ready);
  // An all-tracks job may also advance the current track meter. Only its
  // originating row should offer to cancel the job.
  const trackJob =
    downloading &&
    showCurrent &&
    (!hasService ||
      downloads.job.every(
        (file) =>
          track?.resources?.some((r) => r.id === file.id) ||
          track?.pads?.some((r) => r.id === file.id),
      ));
  const serviceJob = downloading && !trackJob;
  if (app === "slides")
    actions.push({
      id: "ppt",
      label: tr("Export service to PowerPoint"),
      icon: "slides",
      disabled: !powerPoint,
      choose: () => powerPoint?.(),
    });
  return (
    <SyncMenu
      actions={actions}
      connection={connection}
      disconnected={disconnected}
      reconnecting={reconnecting}
      complete={complete}
      downloading={downloading || (savingContent && (!!pending || preparing))}
      missing={available && !ready && !checkingCopy}
      downloadIssue={!!(contentError || error || downloads.error)}
    >
      {available && (
        <Status
          icon={app === "charts" ? "book" : "slides"}
          label={app === "charts" ? tr("Charts") : tr("Slides")}
          progress={content}
          ready={content === 1}
          cancel={
            savingContent
              ? pending
                ? () => pending.abort()
                : cancelContent
              : undefined
          }
          action={contentAction}
        />
      )}
      {showCurrent && track && (
        <Status
          icon="music"
          label={tr("Current track")}
          {...current}
          action={audioAction(track, "track")}
          cancel={trackJob ? downloads.cancel : undefined}
        />
      )}
      {hasService && service && (
        <Status
          icon="music"
          label={showCurrent ? tr("All tracks") : tr("Tracks")}
          {...all}
          action={audioAction(service, "service")}
          cancel={serviceJob ? downloads.cancel : undefined}
        />
      )}
      {(contentError || error || downloads.error) && (
        <span className="error" role="alert">
          {contentError || error || downloads.error}
        </span>
      )}
    </SyncMenu>
  );
}
function Status({
  label,
  icon,
  progress,
  ready,
  cancel,
  action,
}: {
  action: {
    label: string;
    confirmation?: string;
    disabled: boolean;
    choose: () => void;
  };
  label: string;
  icon: string;
  progress: number;
  ready: boolean;
  cancel?: () => void;
}) {
  const confirm = useConfirmation();
  const buttonLabel = cancel ? tr("Cancel download") : action.label;
  const percent = ready ? 100 : Math.min(99, Math.floor(progress * 100));
  return (
    <div className="offline-row">
      <div>
        <div className="offline-label">
          <AppIcon name={icon} />
          <strong>{label}</strong>
          <span>
            {ready
              ? tr("Available offline")
              : percent
                ? percent + "%"
                : cancel
                  ? tr("Downloading…")
                  : tr("Not downloaded")}
          </span>
        </div>
        <div
          className="offline-meter"
          role="progressbar"
          aria-label={label}
          aria-valuenow={percent}
        >
          <div style={{ width: percent + "%" }} />
        </div>
      </div>
      <button
        type="button"
        className="secondary offline-row-action"
        title={buttonLabel}
        aria-label={buttonLabel}
        disabled={!cancel && action.disabled}
        onClick={async (event) => {
          if (cancel) {
            cancel();
            return;
          }
          if (action.confirmation) {
            event.currentTarget
              .closest<HTMLElement>("[popover]")
              ?.hidePopover();
            if (!(await confirm(action.confirmation))) return;
          }
          action.choose();
        }}
      >
        <AppIcon
          name={cancel ? "close" : action.confirmation ? "check" : "download"}
        />
      </button>
    </div>
  );
}
