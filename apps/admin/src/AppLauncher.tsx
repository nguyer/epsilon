import { t as tr, useLanguage } from "./i18n";
import { AppIcon } from "./AppIcon";
import { useCurrentUser, useOfflineSession, canAccess } from "./auth";
import {
  useId,
  useState,
  useLayoutEffect,
  useRef,
  type MouseEvent,
} from "react";
import { apps, appLinkProps, appLinkTarget, openAppRoute } from "./routes";
import { useToolbarPopout } from "./useToolbarPopout";
import { useSidebar } from "./Sidebar";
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
  const language = useLanguage();
  const offline = useOfflineSession();
  const systemSettings = appLinkProps("/settings", offline);
  const { open, close, hostProps, triggerProps } = useToolbarPopout();
  const phone = useSidebar()?.small;
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const screen = dialog.current;
    if (phone && open && screen) {
      screen.showModal();
      return () => screen.close();
    }
  }, [phone, open]);
  const [leaving, setLeaving] = useState(false);
  const menuId = useId();
  async function openPath(e: MouseEvent<HTMLAnchorElement>) {
    if (leaving) {
      e.preventDefault();
      return;
    }
    const path = appLinkTarget(e, offline);
    if (!path) return;
    e.preventDefault();
    if (path === location.pathname + location.search + location.hash) {
      close();
      return;
    }
    setLeaving(true);
    try {
      close();
      if (!beforeLeave || (await beforeLeave())) openAppRoute(path);
    } finally {
      setLeaving(false);
    }
  }
  const links = (
    <nav
      inert={!open}
      id={menuId}
      className={
        phone ? "app-launcher-links" : "app-launcher-links animated-popout"
      }
      aria-label={tr("Apps")}
    >
      <a
        className="launcher-home-link"
        href="/"
        aria-label={tr("My home")}
        aria-current={location.pathname === "/" ? "page" : undefined}
        aria-disabled={leaving}
        onClick={(e) => void openPath(e)}
      >
        <AppIcon name="bible" />
        <span>εpsilon</span>
      </a>
      {!phone && <span className="launcher-heading">{tr("APPS")}</span>}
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
                onClick={link.href ? (e) => void openPath(e) : undefined}
              >
                <AppIcon name={app.icon} />
                <span>{app.name}</span>
              </a>
            );
          })}
      </div>
      <a
        className="launcher-footer-link"
        href={
          language === "es"
            ? "https://nguyer.github.io/epsilon/es-419"
            : "https://nguyer.github.io/epsilon/"
        }
        target="_blank"
        rel="noopener noreferrer"
        onClick={close}
      >
        <AppIcon name="help" />
        <span>{tr("Help")}</span>
      </a>
      {user?.userType === "Admin" && (
        <a
          className="launcher-footer-link"
          {...systemSettings}
          aria-current={location.pathname === "/settings" ? "page" : undefined}
          aria-disabled={systemSettings["aria-disabled"] || leaving}
          onClick={systemSettings.href ? (e) => void openPath(e) : undefined}
        >
          <AppIcon name="settings" />
          <span>{tr("System settings")}</span>
        </a>
      )}
    </nav>
  );
  return (
    <div
      className="app-launcher"
      {...(phone ? { ref: hostProps.ref } : hostProps)}
    >
      <h1>
        <button
          {...triggerProps}
          type="button"
          className="app-launcher-brand"
          data-no-press-feedback
          aria-label={tr("{v0}, app menu", { v0: name })}
          aria-haspopup={phone ? "dialog" : undefined}
          aria-controls={menuId}
        >
          <AppIcon name={icon} />
          <span>{name}</span>
        </button>
      </h1>
      {phone ? (
        <dialog
          className="launcher-screen"
          ref={dialog}
          aria-label={tr("Apps")}
          onClose={(event) => {
            if (!event.currentTarget.open) close();
          }}
        >
          <div className="launcher-screen-toolbar">
            <strong>{tr("Apps")}</strong>
            <button
              type="button"
              className="secondary toolbar-icon-button"
              aria-label={tr("Close")}
              onClick={close}
            >
              <AppIcon name="close" />
            </button>
          </div>
          {links}
        </dialog>
      ) : (
        links
      )}
    </div>
  );
}
