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
  outputs: { label: "Outputs", icon: "display" },
  pedals: { label: "Foot pedals", icon: "pedal" },
  offline: { label: "Offline cache", icon: "download" },
} as const;
export function PanelToolbar({
  app,
  title,
  label,
  back,
  buttonRef,
  beforeLeave,
}: {
  app: SettingsApp;
  title: string;
  label: string;
  back: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
  beforeLeave?: () => Promise<boolean>;
}) {
  return (
    <header
      className={
        "app-settings-toolbar " +
        (app === "charts" ? "musician-top" : "slides-header")
      }
    >
      <AppBrand
        app={app}
        title={title}
        beforeLeave={beforeLeave}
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
  choose,
  back,
  beforeLeave,
}: {
  app: SettingsApp;
  open: boolean;
  page: SettingsSection;
  detail: boolean;
  pages: Partial<Record<SettingsSection, ReactNode>>;
  choose: (page: SettingsSection) => void;
  back: () => void;
  beforeLeave?: () => Promise<boolean>;
}) {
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
  return (
    <div className="app-settings-layer">
      <section
        className="app-settings-view"
        aria-label={tr("Settings")}
        aria-hidden={!open}
        data-open={open}
        inert={!open}
      >
        <div className="app-settings-body" data-detail={showDetail}>
          <div
            className="app-settings-menu-pane"
            inert={showDetail}
            aria-hidden={showDetail}
          >
            <PanelToolbar
              app={app}
              title={tr("Settings")}
              label={
                app === "charts" ? tr("Back to Charts") : tr("Back to Slides")
              }
              back={back}
              buttonRef={menuBack}
              beforeLeave={beforeLeave}
            />
            <nav className="app-settings-menu" aria-label={tr("Settings")}>
              {settingsSections[app].map((id) => (
                <button
                  type="button"
                  key={id}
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
            className="app-settings-detail"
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
                beforeLeave={beforeLeave}
              />
            )}
            <div className="app-settings-scroll" key={page}>
              <div className="app-settings-content">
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
}: {
  value: "dark" | "light";
  change: (value: "dark" | "light") => void;
}) {
  return (
    <label>
      {tr("Appearance")}
      <select
        value={value}
        onChange={(event) =>
          change(event.target.value === "light" ? "light" : "dark")
        }
      >
        <option value="dark">{tr("Dark")}</option>
        <option value="light">{tr("Light")}</option>
      </select>
    </label>
  );
}
