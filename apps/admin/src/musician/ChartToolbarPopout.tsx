import { useId, type ReactNode } from "react";
import { AppIcon } from "../AppIcon";
import { useToolbarPopout } from "../useToolbarPopout";

export function ChartToolbarPopout({
  label,
  icon,
  active,
  panelClass,
  children,
}: {
  label: string;
  icon: string;
  active: boolean;
  panelClass: string;
  children: ReactNode;
}) {
  const id = useId();
  const { open, hostProps, triggerProps } = useToolbarPopout();
  return (
    <div className="charts-tool-popout" {...hostProps}>
      <button
        type="button"
        className="secondary toolbar-icon-button charts-tool-toggle"
        {...triggerProps}
        data-active={active}
        aria-label={label}
        title={label}
        aria-controls={id}
      >
        <AppIcon name={icon} />
      </button>
      <div
        id={id}
        className={"charts-tool-panel animated-popout " + panelClass}
        inert={!open}
        role="group"
        aria-label={label}
      >
        {children}
      </div>
    </div>
  );
}
