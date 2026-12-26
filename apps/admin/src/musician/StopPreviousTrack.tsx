import { AppIcon } from "../AppIcon";
import { t as tr } from "../i18n";

export function StopPreviousTrack({
  title,
  stop,
  showLabel = false,
}: {
  title: string;
  stop: () => void;
  showLabel?: boolean;
}) {
  const label = tr("Stop previous track: {v0}", { v0: title });
  return (
    <button
      type="button"
      data-transport="stop-previous"
      className="secondary stop-previous-track"
      aria-label={label}
      title={label}
      onClick={stop}
    >
      <AppIcon name="stopPrevious" />
      {showLabel && <span>{tr("Stop previous track")}</span>}
    </button>
  );
}
