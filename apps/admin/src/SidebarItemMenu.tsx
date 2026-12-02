import { useId, useRef } from "react";
import { AppIcon } from "./AppIcon";
import "./sidebar-item-menu.css";

export type PopoverAction = {
  id: string;
  label: string;
  icon?: string;
  selected?: boolean;
  disabled?: boolean;
} & ({ choose: () => void; href?: never } | { href: string; choose?: never });

export function SidebarItemMenu(props: {
  label: string;
  actions: PopoverAction[];
}) {
  return <ActionPopover {...props} icon="more" className="sidebar-item-more" />;
}

export function ActionPopover({
  label,
  actions,
  icon,
  className,
  disabled = false,
  text,
  primary = false,
  align = "end",
}: {
  label: string;
  actions: PopoverAction[];
  icon: "more" | "download" | "add";
  className: string;
  disabled?: boolean;
  text?: string;
  primary?: boolean;
  align?: "start" | "end";
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        type="button"
        className={(primary ? "" : "secondary ") + className}
        title={label}
        aria-label={label}
        disabled={disabled}
        popoverTarget={id}
        onClick={(event) => {
          const panel = menu.current;
          if (!panel) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          const below = window.innerHeight - bounds.bottom - 8;
          const above = bounds.top - 8;
          const openAbove = below < 220 && above > below;
          panel.dataset.placement = openAbove ? "above" : "below";
          panel.style.left =
            align === "start" ? Math.max(4, bounds.left) + "px" : "";
          panel.style.right =
            align === "end"
              ? Math.max(4, window.innerWidth - bounds.right) + "px"
              : "";
          panel.style.top = openAbove ? "" : `${bounds.bottom + 4}px`;
          panel.style.bottom = openAbove
            ? `${window.innerHeight - bounds.top + 4}px`
            : "";
          panel.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
        }}
      >
        <AppIcon name={icon} />
        {text}
      </button>
      <div
        id={id}
        ref={menu}
        popover="auto"
        className="sidebar-item-menu menu-surface context-menu animated-picker"
        role="group"
        aria-label={label}
      >
        {actions.map(
          ({ id, label, icon, selected, disabled, choose, href }) => {
            const contents = (
              <>
                {icon && icon !== "check" && <AppIcon name={icon} />}
                {label}
                {selected && (
                  <span className="menu-item-check">
                    <AppIcon name="check" />
                  </span>
                )}
              </>
            );
            return href ? (
              <a
                key={id}
                className="menu-item"
                href={href}
                onClick={() => menu.current?.hidePopover()}
              >
                {contents}
              </a>
            ) : (
              <button
                key={id}
                type="button"
                className="menu-item"
                aria-pressed={selected}
                disabled={disabled}
                onClick={() => {
                  menu.current?.hidePopover();
                  choose?.();
                }}
              >
                {contents}
              </button>
            );
          },
        )}
      </div>
    </>
  );
}
