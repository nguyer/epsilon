import { useId, useRef } from "react";
import { AppIcon } from "./AppIcon";
import "./sidebar-item-menu.css";

export function SidebarItemMenu({
  label,
  actions,
}: {
  label: string;
  actions: {
    id: string;
    label: string;
    icon?: "copy" | "trash" | "check";
    selected?: boolean;
    disabled?: boolean;
    choose: () => void;
  }[];
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        className="secondary sidebar-item-more"
        title={label}
        aria-label={label}
        popoverTarget={id}
        onClick={(event) => {
          const panel = menu.current;
          if (!panel) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const below = window.innerHeight - bounds.bottom - 8;
          const above = bounds.top - 8;
          const openAbove = below < 220 && above > below;
          panel.style.right = `${Math.max(4, window.innerWidth - bounds.right)}px`;
          panel.style.top = openAbove ? "" : `${bounds.bottom + 4}px`;
          panel.style.bottom = openAbove
            ? `${window.innerHeight - bounds.top + 4}px`
            : "";
          panel.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
        }}
      >
        <AppIcon name="more" />
      </button>
      <div
        id={id}
        ref={menu}
        popover="auto"
        className="sidebar-item-menu"
        role="group"
        aria-label={label}
      >
        {actions.map(({ id, label, icon, selected, disabled, choose }) => (
          <button
            key={id}
            type="button"
            className="secondary"
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => {
              menu.current?.hidePopover();
              choose();
            }}
          >
            {icon && <AppIcon name={icon} />}
            {label}
          </button>
        ))}
      </div>
    </>
  );
}
