import { AppIcon } from "../AppIcon";
import { ActionPopover } from "../SidebarItemMenu";
import { t as tr } from "../i18n";
export function TrackMenus({
  choices,
  selected,
  choose,
}: {
  choices: { id: string; name: string }[];
  selected: string;
  choose: (id: string) => void;
}) {
  return (
    <div className="charts-playback-actions">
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
    </div>
  );
}
export function DisabledTrackMenus() {
  return (
    <div className="charts-playback-actions">
      <button
        type="button"
        className="charts-track-menu secondary"
        aria-label={tr("Choose track")}
        disabled
      >
        <AppIcon name="more" />
      </button>
    </div>
  );
}
