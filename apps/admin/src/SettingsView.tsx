import {
  accentStyle,
  useAccountAppearance,
  type WorkspaceThemeMode,
} from "./appearance";
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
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
  charts: { label: "Charts", icon: "book" },
  slides: { label: "Slides", icon: "slides" },
  display: { label: "Display", icon: "display" },
  audio: { label: "Audio", icon: "audio" },
  outputs: { label: "Outputs", icon: "display" },
  pedals: { label: "Foot pedals", icon: "pedal" },
  offline: { label: "Offline cache", icon: "download" },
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
  globalToolbar = false,
}: {
  globalToolbar?: boolean;
  app: SettingsApp;
  title: string;
  label: string;
  back: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <header
      className={
        "app-settings-toolbar " +
        (globalToolbar
          ? "global-settings-toolbar"
          : app === "charts"
            ? "musician-top"
            : app === "slides"
              ? "slides-header"
              : "global-settings-toolbar")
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
    </header>
  );
}

export function SettingsView({
  app,
  open,
  page,
  detail,
  pages,
  nested = false,
  embedded,
  choose,
  back,
}: {
  app: SettingsApp;
  open: boolean;
  page: SettingsSection;
  detail: boolean;
  nested?: boolean;
  embedded?: true | HTMLDivElement;
  pages: Partial<Record<SettingsSection, ReactNode>>;
  choose: (page: SettingsSection) => void;
  back: () => void;
}) {
  const accountAppearance = useAccountAppearance();
  const accountScope = nested || app === "account" || app === "settings";
  const accent = accountScope ? accountAppearance.accentColor : null;
  const small = useSidebar()?.small ?? false;
  const showDetail = small && detail;
  const menuBack = useRef<HTMLButtonElement>(null);
  const detailBack = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && !embedded)
      (showDetail ? detailBack.current : menuBack.current)?.focus({
        preventScroll: true,
      });
  }, [open, showDetail, embedded]);
  if (embedded)
    return embedded === true ? (
      <>{pages[page]}</>
    ) : (
      createPortal(pages[page], embedded)
    );
  const title = tr(sections[page].label);
  const settingsTitle = tr(
    nested && (app === "charts" || app === "slides")
      ? sections[app].label
      : app === "settings"
        ? "System settings"
        : "Settings",
  );
  return (
    <div className="app-settings-layer">
      <section
        className={
          accountScope ? "app-settings-view platform-app" : "app-settings-view"
        }
        data-appearance={
          accountScope ? accountAppearance.appearance : undefined
        }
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
              label={
                nested
                  ? tr("Back to settings")
                  : app === "charts"
                    ? tr("Back to Charts")
                    : app === "slides"
                      ? tr("Back to Slides")
                      : tr("Back")
              }
              back={back}
              globalToolbar={nested}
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
                globalToolbar={nested}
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
