import { t as tr } from "./i18n";
import { AppIcon } from "./AppIcon";
import { useCurrentUser, useOfflineSession, canAccess } from "./auth";
import { useId, useState, type MouseEvent } from "react";
import {
  apps,
  appLinkProps,
  offlineLinkTarget,
  openOfflineRoute,
} from "./routes";
import { useToolbarPopout } from "./useToolbarPopout";
import "./launcher.css";
export function AppLauncher({
  name,
  icon,
  beforeLeave,
}: {
  name: string;
  icon: string;
  beforeLeave?: () => Promise<boolean>;
}) {
  const user = useCurrentUser();
  const offline = useOfflineSession();
  const systemSettings = appLinkProps("/settings", offline);
  const { open, close, hostProps, triggerProps } = useToolbarPopout();
  const [leaving, setLeaving] = useState(false);
  const menuId = useId();
  async function openPath(e: MouseEvent<HTMLAnchorElement>, path: string) {
    if (leaving) {
      e.preventDefault();
      return;
    }
    const localPath = offlineLinkTarget(e, offline);
    if (
      (beforeLeave || localPath) &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      e.button === 0
    ) {
      e.preventDefault();
      setLeaving(true);
      try {
        if (beforeLeave && !(await beforeLeave())) {
          close();
          return;
        }
        close();
        if (localPath) openOfflineRoute(localPath);
        else location.assign(path);
      } finally {
        setLeaving(false);
      }
    }
  }
  return (
    <div className="app-launcher" {...hostProps}>
      <h1>
        <button
          {...triggerProps}
          type="button"
          className="app-launcher-brand"
          aria-label={tr("{v0}, app menu", { v0: name })}
          aria-controls={menuId}
        >
          <AppIcon name={icon} />
          <span>{name}</span>
        </button>
      </h1>
      <nav
        inert={!open}
        id={menuId}
        className="app-launcher-links"
        aria-label={tr("Apps")}
      >
        <a
          className="launcher-home-link"
          href="/"
          aria-label={tr("My home")}
          aria-current={location.pathname === "/" ? "page" : undefined}
          aria-disabled={leaving}
          onClick={(e) => void openPath(e, "/")}
        >
          <AppIcon name="bible" />
          <span>εpsilon</span>
        </a>
        <span className="launcher-heading">{tr("APPS")}</span>
        <div>
          {apps
            .filter((app) => canAccess(user, app.path.slice(1)))
            .map((app) => {
              const link = appLinkProps(app.path, offline);
              return (
                <a
                  key={app.path}
                  {...link}
                  aria-current={
                    location.pathname.startsWith(app.path) ? "page" : undefined
                  }
                  aria-disabled={link["aria-disabled"] || leaving}
                  onClick={
                    link.href ? (e) => void openPath(e, link.href) : undefined
                  }
                >
                  <AppIcon name={app.icon} />
                  <span>{app.name}</span>
                </a>
              );
            })}
        </div>
        {user?.userType === "Admin" && (
          <a
            className="system-settings-link"
            {...systemSettings}
            aria-current={
              location.pathname === "/settings" ? "page" : undefined
            }
            aria-disabled={systemSettings["aria-disabled"] || leaving}
            onClick={
              systemSettings.href
                ? (e) => void openPath(e, "/settings")
                : undefined
            }
          >
            <AppIcon name="settings" />
            <span>{tr("System settings")}</span>
          </a>
        )}
      </nav>
    </div>
  );
}
