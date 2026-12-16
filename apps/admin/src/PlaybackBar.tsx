import type { CSSProperties, ReactNode } from "react";
import { t as tr } from "./i18n";
import { AppIcon } from "./AppIcon";
import type { SaveState } from "./audio/preferences";
import { StopPreviousTrack } from "./musician/StopPreviousTrack";

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export function PlaybackBar({
  dock,
  ready = false,
  loading = false,
  buffering = false,
  working = false,
  playing = false,
  position = 0,
  duration = 0,
  togglePlayback,
  stopPlayback,
  seek,
  preferenceStatus,
  audioNotice,
  previousTrack,
  padButton,
  padNotice,
  mixerAvailable = ready && !loading,
  playbackActions,
  expanded = false,
  mixerId,
  toggleMixer,
}: {
  dock: boolean;
  ready?: boolean;
  loading?: boolean;
  buffering?: boolean;
  working?: boolean;
  playing?: boolean;
  position?: number;
  duration?: number;
  togglePlayback?: () => void;
  stopPlayback?: () => void;
  seek?: (seconds: number) => void;
  preferenceStatus?: SaveState;
  audioNotice?: string;
  previousTrack?: { title: string; stop: () => void };
  playbackActions?: ReactNode;
  padButton?: ReactNode;
  padNotice?: string;
  mixerAvailable?: boolean;
  expanded?: boolean;
  mixerId?: string;
  toggleMixer?: () => void;
}) {
  return (
    <div
      className={dock ? "charts-playback-bar" : "transport"}
      data-ready={ready && !loading}
      aria-busy={loading || buffering}
    >
      <button
        type="button"
        className={buffering ? "is-buffering" : ""}
        aria-label={
          buffering ? tr("Buffering audio") : playing ? tr("Pause") : tr("Play")
        }
        title={
          buffering ? tr("Buffering audio") : playing ? tr("Pause") : tr("Play")
        }
        disabled={!ready || loading || working}
        aria-busy={loading || buffering || working}
        onClick={togglePlayback}
      >
        {dock ? (
          <AppIcon name={buffering ? "reload" : playing ? "pause" : "play"} />
        ) : buffering ? (
          tr("Buffering…")
        ) : playing ? (
          tr("Pause")
        ) : (
          tr("Play")
        )}
      </button>
      <button
        type="button"
        className="secondary"
        aria-label={tr("Stop")}
        title={tr("Stop")}
        disabled={!ready || loading || working}
        onClick={stopPlayback}
      >
        {dock ? <AppIcon name="stop" /> : tr("Stop")}
      </button>
      {padButton}
      {previousTrack && <StopPreviousTrack {...previousTrack} />}
      <label className="player-seek">
        {!dock && <span>{tr("Playback position")}</span>}
        <input
          aria-label={tr("Playback position")}
          type="range"
          min={0}
          max={duration}
          step={0.1}
          value={position}
          style={
            dock
              ? ({
                  "--playback-progress": duration
                    ? `${(position / duration) * 100}%`
                    : "0%",
                } as CSSProperties)
              : undefined
          }
          disabled={!ready || loading || working}
          onChange={(e) => seek?.(Number(e.target.value))}
        />
      </label>
      <output aria-label={tr("Playback time")} aria-live="off">
        {clock(position)} / {clock(duration)}
        {preferenceStatus && (
          <span
            className="mix-save-indicator"
            data-state={preferenceStatus}
            role="status"
            aria-label={
              preferenceStatus === "error"
                ? tr("Mix not saved. Retrying automatically.")
                : preferenceStatus === "saving"
                  ? tr("Saving mix")
                  : tr("Mix saved")
            }
            title={
              preferenceStatus === "error"
                ? tr("Mix not saved. Retrying automatically.")
                : preferenceStatus === "saving"
                  ? tr("Saving mix")
                  : tr("Mix saved")
            }
          />
        )}
      </output>
      <span className="audio-connection-notice" role="status">
        {audioNotice}
      </span>
      {padNotice && (
        <span className="audio-connection-notice" role="alert">
          {padNotice}
        </span>
      )}
      {playbackActions}
      {dock && (
        <button
          type="button"
          className="dock-toggle secondary"
          data-no-press-feedback
          aria-label={expanded ? tr("Collapse mixer") : tr("Expand mixer")}
          title={expanded ? tr("Collapse mixer") : tr("Expand mixer")}
          disabled={!mixerAvailable || !toggleMixer}
          aria-expanded={expanded}
          aria-controls={mixerId}
          onClick={toggleMixer}
        >
          <AppIcon name={expanded ? "chevronDown" : "chevronUp"} />
        </button>
      )}
    </div>
  );
}
