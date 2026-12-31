import type { TrackTime } from "./track-time";
import { t as tr } from "../i18n";
export function TrackStatus({ time }: { time?: TrackTime }) {
  if (!time) return <small>{tr("Waiting for a track")}</small>;
  const seconds = Math.max(0, Math.floor(time.position / 1000));
  return (
    <div>
      <bdi>
        {time.title} · {time.musicalKey}
      </bdi>
      <br />
      <small>
        {
          {
            playing: tr("Playing"),
            paused: tr("Paused"),
            buffering: tr("Buffering"),
            ended: tr("Ended"),
            stopped: tr("Stopped"),
          }[time.status]
        }{" "}
        · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </small>
    </div>
  );
}
