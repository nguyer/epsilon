import { type ReactNode } from "react";
import { t as tr } from "../i18n";
import { WorkspaceTabs } from "../WorkspaceNavigation";

export type ChartMixerControls = {
  expanded: boolean;
  toggle: () => void;
  tab: "track" | "pad";
  choose: (tab: "track" | "pad") => void;
  button: ReactNode;
  notice: string;
  panel: ReactNode;
  selector: ReactNode;
  active?: boolean;
  fadePads?: () => void;
};
export function TrackSelector({
  choices,
  selected,
  choose,
}: {
  choices: { id: string; name: string }[];
  selected: string;
  choose: (id: string) => void;
}) {
  return (
    <select
      aria-label={tr("Choose track")}
      value={selected}
      disabled={!choices.length}
      onChange={(event) => choose(event.target.value)}
    >
      {choices.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}
export function ChartMixerTabs({
  tab,
  choose,
  selector,
  trackSelector,
}: Pick<ChartMixerControls, "tab" | "choose" | "selector"> & {
  trackSelector?: ReactNode;
}) {
  return (
    <div className="chart-mixer-tabs">
      <WorkspaceTabs
        label={tr("Mixer sections")}
        items={[
          { id: "track", label: tr("Track") },
          ...(selector ? [{ id: "pad", label: tr("Pad") }] : []),
        ]}
        value={tab}
        choose={(id) => choose(id === "pad" ? "pad" : "track")}
      />
      {tab === "pad" ? selector : trackSelector}
    </div>
  );
}
