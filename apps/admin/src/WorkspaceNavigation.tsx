import { useDroppable } from "@dnd-kit/core";
import type { MouseEventHandler } from "react";
import { t as tr } from "./i18n";
import { Sidebar, useSidebar } from "./Sidebar";
import { AppIcon } from "./AppIcon";
import { appLinkTarget, openAppRoute } from "./routes";
import "./people.css";
export function WorkspaceTabs({
  items,
  value,
  choose,
  disabled = false,
  label,
}: {
  items: { id: string; label: string }[];
  value: string;
  choose: (id: string) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <nav className="people-tabs" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          disabled={disabled}
          aria-current={value === item.id ? "page" : undefined}
          className={value === item.id ? "selected" : ""}
          onClick={() => choose(item.id)}
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}

type WorkspaceNavigationItem = {
  id: string;
  label: string;
  href: string;
  icon: string;
  indented?: boolean;
  acceptsDrop?: boolean;
};

function WorkspaceSidebarLink({
  item,
  active,
  disabled,
  visible,
  onClick,
}: {
  item: WorkspaceNavigationItem;
  active: boolean;
  disabled: boolean;
  visible: boolean;
  onClick: MouseEventHandler<HTMLAnchorElement>;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: item.id,
    disabled: disabled || !visible || !item.acceptsDrop,
  });
  return (
    <a
      className="sidebar-entry"
      ref={item.acceptsDrop ? setNodeRef : undefined}
      href={disabled ? undefined : item.href}
      data-indented={item.indented || undefined}
      data-drop-target={isOver || undefined}
      role={disabled ? "link" : undefined}
      aria-disabled={disabled || undefined}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      <AppIcon name={item.icon} />
      <span>{item.label}</span>
    </a>
  );
}

export function WorkspaceSidebar({
  label,
  items,
  active,
  beforeNavigate,
  disabled = false,
}: {
  label: string;
  items: WorkspaceNavigationItem[];
  active: string;
  beforeNavigate?: () => Promise<boolean>;
  disabled?: boolean;
}) {
  const sidebar = useSidebar();
  return (
    <Sidebar beforeNavigate={beforeNavigate}>
      <nav className="workspace-navigation" aria-label={label}>
        {items.map((item) => (
          <WorkspaceSidebarLink
            key={item.id}
            item={item}
            active={active === item.id}
            disabled={disabled}
            visible={sidebar?.open ?? true}
            onClick={(event) => {
              if (disabled) return;
              const path = appLinkTarget(event, false);
              if (!path) return;
              event.preventDefault();
              void (async () => {
                if (beforeNavigate && !(await beforeNavigate())) return;
                openAppRoute(path);
                sidebar?.closeSmall();
              })();
            }}
          />
        ))}
      </nav>
    </Sidebar>
  );
}
