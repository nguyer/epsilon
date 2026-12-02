import { AnimatedDetails } from "./AnimatedDetails";
import { t as tr } from "./i18n";
import { Sidebar, useSidebar } from "./Sidebar";
import type { ReactNode } from "react";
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
type SidebarItem = {
  id: string;
  label: string;
  detail?: string;
  icon?: ReactNode;
  trailingIcon?: ReactNode;
};
export function WorkspaceSidebar({
  label,
  items,
  selected,
  choose,
  addLabel,
  add,
  disabled = false,
  filters,
  tools,
  sections = [],
}: {
  label: string;
  items: SidebarItem[];
  sections?: { id: string; label: string; items: SidebarItem[] }[];
  selected?: string | null;
  choose: (id: string) => void;
  addLabel?: string;
  add?: () => void;
  disabled?: boolean;
  filters?: ReactNode;
  tools?: ReactNode;
}) {
  const sidebar = useSidebar();
  const renderItems = (list: SidebarItem[]) =>
    list.map((item) => (
      <button
        key={item.id}
        type="button"
        disabled={disabled}
        className={`${selected === item.id ? "" : "secondary"} ${item.icon ? "workspace-sidebar-has-icon" : ""} ${item.trailingIcon ? "workspace-sidebar-has-status" : ""}`}
        aria-current={selected === item.id ? "true" : undefined}
        onClick={() => {
          choose(item.id);
          sidebar?.closeSmall();
        }}
      >
        {item.icon || item.trailingIcon ? (
          <span className="workspace-sidebar-item-heading">
            {item.icon}
            <span className="workspace-sidebar-item-label">{item.label}</span>
          </span>
        ) : (
          item.label
        )}
        {item.detail && <small>{item.detail}</small>}
        {item.trailingIcon && (
          <span className="workspace-sidebar-status">{item.trailingIcon}</span>
        )}
      </button>
    ));
  return (
    <Sidebar>
      <aside className="people-sidebar" aria-label={label}>
        {(add || filters || tools) && (
          <div className="people-sidebar-actions">
            <div className="workspace-sidebar-toolbar">
              {add && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    add?.();
                    sidebar?.closeSmall();
                  }}
                >
                  <svg
                    className="people-plus-icon"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path
                      d="M12 5v14M5 12h14"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                  </svg>
                  {addLabel}
                </button>
              )}
              {tools}
            </div>
            {filters}
          </div>
        )}
        <div className="people-list">
          {renderItems(items)}
          {sections
            .filter((section) => section.items.length > 0)
            .map((section) => (
              <AnimatedDetails
                key={section.id}
                className="workspace-list-section"
                heading={section.label}
              >
                {renderItems(section.items)}
              </AnimatedDetails>
            ))}
          {!items.length &&
            !sections.some((section) => section.items.length) && (
              <p className="workspace-list-empty">
                {tr("No {v0}.", { v0: label.toLocaleLowerCase() })}
              </p>
            )}
        </div>
      </aside>
    </Sidebar>
  );
}
