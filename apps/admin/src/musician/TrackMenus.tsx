import { AppIcon } from "../AppIcon";
import type { Resource } from "@church/music-model";
import type { SavedAudio } from "../audio/device-store";
import { ActionPopover, type PopoverAction } from "../SidebarItemMenu";
import { t as tr } from "../i18n";
import { trackDownloaded } from "./offline-status";
import type { useTrackDownloads } from "./ServiceAudioCache";

export function TrackMenus({
  choices,
  selected,
  choose,
  downloads,
  track,
  service,
  savedAudio,
  cacheOnly,
}: {
  choices: { id: string; name: string }[];
  selected: string;
  choose: (id: string) => void;
  downloads: ReturnType<typeof useTrackDownloads>;
  track: {
    resources: Resource[];
    arrangementIds: string[];
    pads?: Resource[];
    chart?: (signal: AbortSignal) => Promise<void>;
  };
  service?: {
    resources: Resource[] | null;
    arrangementIds: string[];
    pads?: Resource[];
  };
  savedAudio: SavedAudio[];
  cacheOnly: boolean;
}) {
  const downloadActions: PopoverAction[] = [];
  function downloadAction(
    id: string,
    scope: {
      resources: Resource[] | null;
      arrangementIds: string[];
      pads?: Resource[];
      chart?: (signal: AbortSignal) => Promise<void>;
    },
    saveLabel: string,
    clearLabel: string,
  ) {
    const { resources, arrangementIds } = scope;
    const clear =
      trackDownloaded(resources ?? [], savedAudio) ||
      (cacheOnly &&
        !!resources?.some(({ id }) =>
          savedAudio.some((file) => file.id === id),
        ));
    return {
      id,
      label: clear ? clearLabel : saveLabel,
      icon: clear ? "trash" : "download",
      disabled: downloads.busy || !resources?.length || (cacheOnly && !clear),
      choose: () => {
        if (resources)
          void downloads.run(
            resources,
            arrangementIds,
            clear,
            scope.pads,
            scope.chart,
          );
      },
    };
  }
  downloadActions.push(
    downloadAction(
      "track",
      track,
      tr("Download track"),
      tr("Clear downloaded track"),
    ),
  );
  if (service)
    downloadActions.push(
      downloadAction(
        "service",
        service,
        tr("Download all tracks for this service"),
        tr("Clear all downloaded tracks for this service"),
      ),
    );
  if (downloads.progress !== null)
    downloadActions.push({
      id: "cancel",
      label: tr("Cancel download"),
      icon: "close",
      choose: downloads.cancel,
    });
  return (
    <div className="charts-playback-actions">
      <ActionPopover
        label={tr("Download")}
        icon="download"
        className="charts-track-menu"
        actions={downloadActions}
      />
      <ActionPopover
        label={tr("Choose track")}
        icon="more"
        className="charts-track-menu"
        actions={choices.map(({ id, name }) => ({
          id,
          label: name,
          selected: id === selected,
          icon: "music",
          choose: () => choose(id),
        }))}
      />
      <TrackDownloadStatus downloads={downloads} />
    </div>
  );
}

export function DisabledTrackMenus({
  downloads,
}: {
  downloads: ReturnType<typeof useTrackDownloads>;
}) {
  return (
    <div className="charts-playback-actions">
      <button
        type="button"
        className="charts-track-menu secondary"
        aria-label={tr("Download")}
        disabled
      >
        <AppIcon name="download" />
      </button>
      <button
        type="button"
        className="charts-track-menu secondary"
        aria-label={tr("Choose track")}
        disabled
      >
        <AppIcon name="more" />
      </button>
      <TrackDownloadStatus downloads={downloads} />
    </div>
  );
}

function TrackDownloadStatus({
  downloads,
}: {
  downloads: ReturnType<typeof useTrackDownloads>;
}) {
  return (
    <>
      {downloads.progress !== null && (
        <progress
          className="charts-track-progress"
          max={1}
          value={downloads.progress}
          aria-label={tr("Audio download progress")}
        />
      )}
      {downloads.error && (
        <span className="charts-track-download-error" role="alert">
          {downloads.error}
        </span>
      )}
    </>
  );
}
