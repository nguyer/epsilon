import { t as tr } from "./i18n";
import { AppIcon } from "./AppIcon";
import { useCurrentUser, canAccess } from "./auth";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { apps, appHref } from "./routes";
import "./launcher.css";
export function AppLauncher({
  beforeLeave,
}: {
  beforeLeave?: () => Promise<boolean>;
}) {
  const user = useCurrentUser();
  const [open, setOpen] = useState(false),
    [leaving, setLeaving] = useState(false);
  const host = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!host.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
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
        else setOpen(false);
      } finally {
        setLeaving(false);
      }
    }
  }
  return (
    <div className="app-launcher" ref={host}>
      <button
        ref={button}
        type="button"
        className="app-launcher-toggle secondary"
        aria-label={tr("Apps")}
        title={tr("Apps")}
        aria-expanded={open}
        aria-controls="app-launcher-links"
        onClick={() => setOpen(!open)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {[3, 10, 17].flatMap((x) =>
            [3, 10, 17].map((y) => (
              <rect
                key={`${x}-${y}`}
                x={x}
                y={y}
                width="4"
                height="4"
                rx="0.5"
              />
            )),
          )}
        </svg>
      </button>
      {open && (
        <nav
          id="app-launcher-links"
          className="app-launcher-links"
          aria-label={tr("Apps")}
        >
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
      )}
    </div>
  );
}
