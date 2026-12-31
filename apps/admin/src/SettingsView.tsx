import {
  accentStyle,
  useAccountAppearance,
  type WorkspaceThemeMode,
} from "./appearance";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { AppBrand } from "./AppHeader";
import { AppIcon } from "./AppIcon";
import { t as tr } from "./i18n";
import { useSidebar } from "./Sidebar";
import {
  settingsSections,
  type SettingsApp,
  type SettingsSection,
} from "./settings-navigation";
import "./settings-view.css";

const sections = {
  display: { label: "Display", icon: "display" },
  audio: { label: "Audio", icon: "audio" },
  outputs: { label: "Slide outputs", icon: "outputs" },
  pedals: { label: "Foot pedals", icon: "pedal" },
  profile: { label: "Profile", icon: "user" },
  storage: { label: "Storage", icon: "storage" },
  connections: { label: "Connected applications", icon: "link" },
  security: { label: "Security", icon: "lock" },
  password: { label: "Password", icon: "lock" },
  preferences: { label: "Preferences", icon: "settings" },
  appearance: { label: "Appearance", icon: "palette" },
  "data-management": { label: "Data Management", icon: "folder" },
  "language-location": { label: "Language and location", icon: "globe" },
} as const;
export function PanelToolbar({
  app,
  title,
  label,
  back,
  buttonRef,
  children,
}: {
  app: SettingsApp | "slides" | "songs" | "charts";
  title: string;
  label: string;
  back: () => void;
  children?: ReactNode;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <header
      className={
        "app-settings-toolbar " +
        (app === "slides" ? "slides-header" : "global-settings-toolbar")
      }
    >
      <AppBrand
        app={app}
        title={title}
        leading={
          <button
            type="button"
            className="secondary toolbar-icon-button app-settings-back"
            ref={buttonRef}
            aria-label={label}
            title={label}
            onClick={back}
          >
            <AppIcon name="back" />
          </button>
        }
      />
      {children}
    </header>
  );
}

export function SettingsView({
  app,
  open,
  page,
  detail,
  pages,
  choose,
  back,
}: {
  app: SettingsApp;
  open: boolean;
  page: SettingsSection;
  detail: boolean;
  pages: Partial<Record<SettingsSection, ReactNode>>;
  choose: (page: SettingsSection) => void;
  back: () => void;
}) {
  const accountAppearance = useAccountAppearance();
  const accent = accountAppearance.accentColor;
  const small = useSidebar()?.small ?? false;
  const showDetail = small && detail;
  const menuBack = useRef<HTMLButtonElement>(null);
  const detailBack = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open)
      (showDetail ? detailBack.current : menuBack.current)?.focus({
        preventScroll: true,
      });
  }, [open, showDetail]);
  const title = tr(sections[page].label);
  const settingsTitle = tr(app === "settings" ? "System settings" : "Settings");
  return (
    <div className="app-settings-layer">
      <section
        className="app-settings-view platform-app"
        data-appearance={accountAppearance.appearance}
        data-custom-accent={accent ? "true" : undefined}
        style={accentStyle(accent)}
        aria-label={settingsTitle}
        aria-hidden={!open}
        data-open={open}
        inert={!open}
      >
        <div className="app-settings-body">
          <div
            className="app-settings-menu-pane"
            inert={showDetail}
            aria-hidden={showDetail}
          >
            <PanelToolbar
              app={app}
              title={settingsTitle}
              label={tr("Back")}
              back={back}
              buttonRef={menuBack}
            />
            <nav className="app-settings-menu" aria-label={settingsTitle}>
              {settingsSections[app]
                .filter((id) => id in pages)
                .map((id) => (
                  <button
                    type="button"
                    key={id}
                    className="sidebar-entry"
                    aria-current={!small && page === id ? "page" : undefined}
                    onClick={() => choose(id)}
                  >
                    <AppIcon name={sections[id].icon} />
                    <span>{tr(sections[id].label)}</span>
                    <AppIcon name="chevronRight" />
                  </button>
                ))}
            </nav>
          </div>
          <section
            className={
              small
                ? "app-settings-detail page-slide-over"
                : "app-settings-detail"
            }
            aria-label={title}
            inert={small && !detail}
            aria-hidden={small && !detail}
          >
            {small && (
              <PanelToolbar
                app={app}
                title={title}
                label={tr("Back to settings")}
                back={back}
                buttonRef={detailBack}
              />
            )}
            <div className="app-settings-scroll" key={page}>
              <div className="app-settings-content" data-app={app}>
                {!small && <h1>{title}</h1>}
                {pages[page]}
              </div>
            </div>
          </section>
        </div>
      </section>
    </div>
  );
}

export function SettingsAppearance({
  value,
  change,
  followEpsilon = false,
  disabled = false,
}: {
  value: WorkspaceThemeMode;
  change: (value: WorkspaceThemeMode) => void;
  followEpsilon?: boolean;
  disabled?: boolean;
}) {
  return (
    <label>
      {tr("Theme")}
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => change(event.target.value as WorkspaceThemeMode)}
      >
        <option value="light">{tr("Light")}</option>
        <option value="dark">{tr("Dark")}</option>
        <option value="system">{tr("Follow system")}</option>
        {followEpsilon && (
          <option value="epsilon">{tr("Follow Epsilon")}</option>
        )}
      </select>
    </label>
  );
}
