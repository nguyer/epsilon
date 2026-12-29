import { useEffect, useId, useRef, type ReactNode } from "react";
import { AppIcon } from "./AppIcon";
import "./sidebar-item-menu.css";

export type PopoverAction = {
  id: string;
  label: string;
  icon?: string;
  selected?: boolean;
  disabled?: boolean;
} & (
  | { choose: () => void; href?: never; submenu?: never }
  | { href: string; download?: string; choose?: never; submenu?: never }
  | { submenu: PopoverAction[]; choose?: never; href?: never }
);

export function SidebarItemMenu(props: {
  label: string;
  actions: PopoverAction[];
}) {
  return <ActionPopover {...props} icon="more" className="sidebar-item-more" />;
}

export function ActionPopover({
  label,
  actions = [],
  children,
  active,
  icon,
  className,
  disabled = false,
  text,
  primary = false,
  align = "end",
  triggerRef,
}: {
  label: string;
  actions?: PopoverAction[];
  children?: ReactNode;
  active?: boolean;
  icon:
    | import("./offline/sync-state").SyncState
    | "more"
    | "download"
    | "add"
    | "filter"
    | import("react").ReactElement;
  className: string;
  disabled?: boolean;
  text?: string;
  primary?: boolean;
  align?: "start" | "end";
  triggerRef?: import("react").Ref<HTMLButtonElement>;
}) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const close = () => menu.current?.hidePopover();
  return (
    <>
      <button
        type="button"
        className={(primary ? "" : "secondary ") + className}
        title={label}
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        ref={triggerRef}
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
          panel.style.setProperty(
            "--popover-end",
            align === "end"
              ? Math.max(4, window.innerWidth - bounds.right) + "px"
              : "auto",
          );
          panel.style.top = openAbove ? "" : `${bounds.bottom + 4}px`;
          panel.style.bottom = openAbove
            ? `${window.innerHeight - bounds.top + 4}px`
            : "";
          panel.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
        }}
      >
        {typeof icon === "string" ? <AppIcon name={icon} /> : icon}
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
        {children}
        {actions.map((action) => (
          <MenuItem key={action.id} action={action} close={close} />
        ))}
      </div>
    </>
  );
}

function MenuItem({
  action,
  close,
}: {
  action: PopoverAction;
  close: () => void;
}) {
  const { label, icon, selected, disabled, href, choose, submenu } = action;
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const hasSubmenu = !!submenu;
  useEffect(() => {
    const button = trigger.current;
    const child = panel.current;
    const parent = button?.parentElement;
    if (!button || !child || !parent) return;

    let dismiss: ReturnType<typeof setTimeout> | undefined;
    function cancelDismiss() {
      clearTimeout(dismiss);
      dismiss = undefined;
    }
    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || !(event.target instanceof Node))
        return;
      if (button.contains(event.target) || child.contains(event.target)) {
        cancelDismiss();
      } else if (dismiss === undefined && child.matches(":popover-open")) {
        dismiss = setTimeout(() => {
          dismiss = undefined;
          child.hidePopover();
        }, 500);
      }
    };
    parent.addEventListener("pointerover", onPointerOver);
    child.addEventListener("beforetoggle", cancelDismiss);
    return () => {
      cancelDismiss();
      parent.removeEventListener("pointerover", onPointerOver);
      child.removeEventListener("beforetoggle", cancelDismiss);
    };
  }, [hasSubmenu]);
  function openSubmenu(trigger: HTMLButtonElement) {
    const child = panel.current;
    const parent = trigger.parentElement;
    if (!child || !parent || child.matches(":popover-open")) return;
    child.showPopover();
    const row = trigger.getBoundingClientRect();
    const bounds = parent.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const right = viewportWidth - bounds.right - 3;
    const left = bounds.left - 3;
    const width = child.offsetWidth;
    const openRight = right >= width || right >= left;
    const x = openRight ? bounds.right - 1 : bounds.left - width + 1;
    child.style.left =
      Math.max(4, Math.min(x, viewportWidth - width - 4)) + "px";
    child.style.top =
      Math.max(
        4,
        Math.min(row.top, window.innerHeight - child.offsetHeight - 4),
      ) + "px";
  }
  const contents = (
    <>
      {icon && icon !== "check" && <AppIcon name={icon} />}
      {label}
      {(submenu || selected) && (
        <span className="menu-item-check">
          <AppIcon name={submenu ? "chevronRight" : "check"} />
        </span>
      )}
    </>
  );
  if (href) {
    return (
      <a
        className="menu-item"
        href={href}
        download={action.download}
        draggable={action.download === undefined ? undefined : false}
        onClick={close}
      >
        {contents}
      </a>
    );
  }
  return (
    <>
      <button
        type="button"
        className="menu-item"
        aria-pressed={selected}
        disabled={disabled}
        ref={trigger}
        popoverTarget={submenu ? id : undefined}
        onPointerEnter={(event) => {
          if (submenu && !disabled && event.pointerType === "mouse")
            openSubmenu(event.currentTarget);
        }}
        onClick={(event) => {
          if (!submenu) {
            close();
            choose?.();
            return;
          }
          event.preventDefault();
          openSubmenu(event.currentTarget);
        }}
      >
        {contents}
      </button>
      {submenu && (
        <div
          id={id}
          ref={panel}
          popover="auto"
          className="sidebar-item-menu sidebar-item-submenu menu-surface context-menu animated-picker"
          role="group"
          aria-label={label}
        >
          {submenu.map((item) => (
            <MenuItem key={item.id} action={item} close={close} />
          ))}
        </div>
      )}
    </>
  );
}
