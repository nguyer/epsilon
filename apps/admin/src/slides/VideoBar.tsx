import { useSyncExternalStore } from "react";
import { PlaybackBar } from "../PlaybackBar";
import { t as tr } from "../i18n";
import { videoControl } from "./video-control";
export function VideoBar({ id, disabled }: { id: number; disabled: boolean }) {
  const state = useSyncExternalStore(
    videoControl.subscribe,
    videoControl.snapshot,
  );
  const v = state?.id === id ? state : undefined;
  return (
    <div className="slides-audio-dock">
      <footer
        className="slides-audio musician-audio"
        aria-label={tr("Video playback")}
      >
        <section className="player musician-player">
          <PlaybackBar
            dock
            video
            ready={!!v && !disabled}
            playing={v?.playing}
            duration={v?.duration}
            position={v?.position}
            togglePlayback={() => {
              if (v)
                videoControl.command(
                  id,
                  !v.playing,
                  v.position >= v.duration ? 0 : v.position,
                );
            }}
            stopPlayback={() => videoControl.command(id, false, 0)}
            seek={(s) => videoControl.command(id, !!v?.playing, s)}
          />
        </section>
      </footer>
    </div>
  );
}
