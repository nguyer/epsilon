import { DeskContext, useDeskPart } from "./slides/audio-desk";
import { createContext, useContext } from "react";
import { useAudioOptions } from "./audio/options";
export const FadeControl = createContext<{
  start: () => void;
  active?: boolean;
  fading?: boolean;
} | null>(null);
import {
  useState,
  type CSSProperties,
  type ReactNode,
  type PointerEvent,
} from "react";
import { t as tr } from "./i18n";
import { AppIcon } from "./AppIcon";
import type { SaveState } from "./audio/preferences";
import { StopPreviousTrack } from "./musician/StopPreviousTrack";

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
export function PlaybackBar({
  dock,
  video = false,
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
  padActive,
  padNotice,
  mixerAvailable = ready && !loading,
  expanded = false,
  mixerId,
  toggleMixer,
}: {
  dock: boolean;
  video?: boolean;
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

  padButton?: ReactNode;
  padActive?: boolean;
  padNotice?: string;
  mixerAvailable?: boolean;
  expanded?: boolean;
  mixerId?: string;
  toggleMixer?: () => void;
}) {
  const options = useAudioOptions();
  const fade = useContext(FadeControl);
  const desk = useContext(DeskContext);
  const fading = fade?.fading ?? false;
  useDeskPart("bar", () => ({
    state: {
      mixer: !!toggleMixer,
      ready,
      loading,
      buffering,
      working,
      playing,
      position,
      duration: Number.isFinite(duration) ? duration : 0,
      fading,
      active: !!(padActive || fade?.active),
      notice: audioNotice,
    },
    toggle: togglePlayback,
    stop: stopPlayback,
    seek,
    fade: fade?.start,
  }));
  return (
    <div
      className={dock ? "charts-playback-bar" : "transport"}
      data-ready={ready && !loading}
      aria-busy={loading || buffering}
    >
      <button
        type="button"
        data-transport="play"
        className={buffering ? "is-buffering" : ""}
        aria-label={
          buffering ? tr("Buffering audio") : playing ? tr("Pause") : tr("Play")
        }
        title={
          buffering ? tr("Buffering audio") : playing ? tr("Pause") : tr("Play")
        }
        disabled={!ready || loading || working}
        aria-busy={loading || buffering || working}
        onClick={
          desk && togglePlayback
            ? () =>
                desk.dispatch(
                  { type: playing ? "pause" : "play" },
                  togglePlayback,
                )
            : togglePlayback
        }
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
      {(!dock || options.stop) && (
        <button
          type="button"
          className="secondary"
          aria-label={tr("Stop")}
          title={tr("Stop")}
          disabled={!ready || loading || working}
          onClick={
            desk && stopPlayback
              ? () => desk.dispatch({ type: "stop" }, stopPlayback)
              : stopPlayback
          }
        >
          {dock ? <AppIcon name="stop" /> : tr("Stop")}
        </button>
      )}
      {dock && options.fade && fade && (
        <button
          type="button"
          data-transport="fade"
          className="secondary audio-fade"
          aria-label={tr("Fade out")}
          title={tr("Fade out")}
          data-fading={fading}
          disabled={
            fading || (!playing && !padActive && !fade.active && !previousTrack)
          }
          onClick={
            desk
              ? () => desk.dispatch({ type: "fade" }, fade.start)
              : fade.start
          }
        >
          <svg className="app-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M3 4L21 20H3Z"
              fill="currentColor"
              stroke="currentColor"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      )}
      {padButton}
      {previousTrack && <StopPreviousTrack {...previousTrack} />}
      <PlaybackSeek
        dock={dock}
        disabled={!ready || loading}
        position={position}
        duration={duration}
        seek={
          working
            ? undefined
            : desk && seek
              ? (seconds) =>
                  desk.dispatch({ type: "seek", seconds }, () => seek(seconds))
              : seek
        }
      />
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

      {dock && !video && (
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

function PlaybackSeek({
  dock,
  disabled,
  position: current,
  duration,
  seek,
}: {
  dock: boolean;
  disabled: boolean;
  position: number;
  duration: number;
  seek?: (seconds: number) => void;
}) {
  const [drag, setDrag] = useState<{
    pointerId: number;
    position: number;
  } | null>(null);
  const position = drag?.position ?? current;
  function readPosition(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    if (disabled || !duration || !box.width) return null;
    // Only the initial touch must be on the slider. Captured drags can
    // leave the bar and still reach either end of the track.
    if (
      event.type === "pointerdown" &&
      (event.clientX < box.left ||
        event.clientX > box.right ||
        event.clientY < box.top ||
        event.clientY > box.bottom)
    )
      return null;
    // The thumb's center stops half a thumb width short of either edge.
    const inset = Math.min(8, box.width / 4);
    const fraction = Math.min(
      1,
      Math.max(0, (event.clientX - box.left - inset) / (box.width - 2 * inset)),
    );
    return Math.min(duration, Math.round(fraction * duration * 10) / 10);
  }
  function cancel(event: PointerEvent<HTMLDivElement>) {
    if (drag?.pointerId === event.pointerId) setDrag(null);
  }
  return (
    <div className="player-seek">
      {!dock && <span>{tr("Playback position")}</span>}
      {/* Keep the native slider for keyboard and accessibility. Only a pointer
          gesture captured here can seek, never a forwarded label click. */}
      <div
        className="playback-scrubber"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          const value = readPosition(event);
          if (value === null) return;
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag({ pointerId: event.pointerId, position: value });
        }}
        onPointerMove={(event) => {
          if (
            drag?.pointerId !== event.pointerId ||
            !event.currentTarget.hasPointerCapture(event.pointerId)
          )
            return;
          const value = readPosition(event);
          if (value !== null)
            setDrag({ pointerId: event.pointerId, position: value });
        }}
        onPointerUp={(event) => {
          if (drag?.pointerId !== event.pointerId) return;
          setDrag(null);
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const value = readPosition(event);
          if (value !== null) seek?.(value);
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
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
          disabled={disabled}
          onChange={(e) => seek?.(Number(e.target.value))}
        />
      </div>
    </div>
  );
}
