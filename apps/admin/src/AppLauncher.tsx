import { t as tr } from "./i18n";
import { AppIcon } from "./AppIcon";
import { useCurrentUser, canAccess } from "./auth";
import { useId, useState, type MouseEvent } from "react";
import { apps, appHref } from "./routes";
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
  const { open, close, hostProps, triggerProps } = useToolbarPopout();
  const [leaving, setLeaving] = useState(false);
  const menuId = useId();
  async function openPath(e: MouseEvent<HTMLAnchorElement>, path: string) {
    if (leaving) {
      e.preventDefault();
      return;
    }
    if (
      beforeLeave &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      e.button === 0
    ) {
      e.preventDefault();
      setLeaving(true);
      try {
        if (await beforeLeave()) location.assign(path);
        else close();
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
            .map((app) => (
              <a
                key={app.path}
                href={appHref(app.path)}
                aria-current={
                  location.pathname.startsWith(app.path) ? "page" : undefined
                }
                aria-disabled={leaving}
                onClick={(e) => void openPath(e, appHref(app.path))}
              >
                <AppIcon name={app.icon} />
                <span>{app.name}</span>
              </a>
            ))}
        </div>
        {user?.userType === "Admin" && (
          <a
            className="system-settings-link"
            href="/settings"
            aria-current={
              location.pathname === "/settings" ? "page" : undefined
            }
            aria-disabled={leaving}
            onClick={(e) => void openPath(e, "/settings")}
          >
            <AppIcon name="settings" />
            <span>{tr("System settings")}</span>
          </a>
        )}
      </nav>
    </div>
  );
}
