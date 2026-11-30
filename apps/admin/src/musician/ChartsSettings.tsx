import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { AppBrand } from "../AppHeader";
import { AppIcon } from "../AppIcon";
import { t as tr } from "../i18n";
import { useSidebar } from "../Sidebar";
import {
  chartsSettingsSections,
  type ChartsSettingsSection,
} from "./charts-settings-navigation";
import "./charts-settings.css";

const sections = {
  display: { label: "Display", icon: "display" },
  audio: { label: "Audio", icon: "audio" },
  pedals: { label: "Foot pedals", icon: "pedal" },
  offline: { label: "Offline cache", icon: "download" },
} as const;
function SettingsToolbar({
  title,
  label,
  back,
  buttonRef,
}: {
  title: string;
  label: string;
  back: () => void;
  buttonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <header className="musician-top charts-settings-toolbar">
      <AppBrand
        app="charts"
        title={title}
        leading={
          <button
            type="button"
            className="secondary charts-settings-back"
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

export function ChartsSettings({
  open,
  page,
  detail,
  pages,
  choose,
  back,
}: {
  open: boolean;
  page: ChartsSettingsSection;
  detail: boolean;
  pages: Record<ChartsSettingsSection, ReactNode>;
  choose: (page: ChartsSettingsSection) => void;
  back: () => void;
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
    <div className="charts-settings-layer">
      <section
        className="charts-settings-view"
        aria-label={tr("Settings")}
        aria-hidden={!open}
        data-open={open}
        inert={!open}
      >
        <div className="charts-settings-body" data-detail={showDetail}>
          <div
            className="charts-settings-menu-pane"
            inert={showDetail}
            aria-hidden={showDetail}
          >
            <SettingsToolbar
              title={tr("Settings")}
              label={tr("Back to Charts")}
              back={back}
              buttonRef={menuBack}
            />
            <nav className="charts-settings-menu" aria-label={tr("Settings")}>
              {chartsSettingsSections.map((id) => (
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
            className="charts-settings-detail"
            aria-label={title}
            inert={small && !detail}
            aria-hidden={small && !detail}
          >
            {small && (
              <SettingsToolbar
                title={title}
                label={tr("Back to settings")}
                back={back}
                buttonRef={detailBack}
              />
            )}
            <div className="charts-settings-scroll" key={page}>
              <div className="charts-settings-content">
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
