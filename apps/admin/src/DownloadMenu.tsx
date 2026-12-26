import { useState } from "react";
import { useConfirmation } from "./Confirmation";
import { AppIcon } from "./AppIcon";
import type { Resource } from "@church/music-model";
import type { SavedAudio } from "./audio/device-store";
import { ActionPopover, type PopoverAction } from "./SidebarItemMenu";
import { t as tr } from "./i18n";
import { audioDownloadStatus } from "./musician/offline-status";
import type { useTrackDownloads } from "./musician/ServiceAudioCache";

import "./download-menu.css";
type Scope = {
  resources: Resource[] | null;
  arrangementIds: string[];
  pads?: Resource[];
  chart?: (signal: AbortSignal) => Promise<void>;
};
export function DownloadMenu({
  app,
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
}: {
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
  const savingContent = !ready && (working || !!pending);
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
    <ActionPopover
      className={
        "toolbar-icon-button download-toggle" +
        (complete ? " downloads-complete" : "")
      }
      label={tr("Download")}
      icon={
        downloading || savingContent
          ? "downloading"
          : ready
            ? "downloaded"
            : "download"
      }
      disabled={!available && !downloads.busy}
      actions={actions}
    >
      <div className="offline-status">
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
      </div>
    </ActionPopover>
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
