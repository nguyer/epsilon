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
};

export function ChartMixerTabs({
  tab,
  choose,
}: Pick<ChartMixerControls, "tab" | "choose">) {
  return (
    <div className="chart-mixer-tabs">
      <WorkspaceTabs
        label={tr("Mixer sections")}
        items={[
          { id: "track", label: tr("Track") },
          { id: "pad", label: tr("Pad") },
        ]}
        value={tab}
        choose={(id) => choose(id === "pad" ? "pad" : "track")}
      />
    </div>
  );
}
